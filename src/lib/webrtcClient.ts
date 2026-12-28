export interface WebRTCDiagnostics {
  connectionState: RTCPeerConnectionState;
  iceConnectionState: RTCIceConnectionState;
  iceGatheringState: RTCIceGatheringState;
  rttMs: number | null;
  jitterMs: number | null;
  packetsLost: number;
  packetLossPercent: number;
  bitrateKbps: number;
  localCandidateType: string;
  remoteCandidateType: string;
  codec: string;
  videoResolution?: string | null;
  videoFps?: number | null;
}

export type CallMediaType = 'audio' | 'video';

export interface WebRTCClientOptions {
  iceServers: RTCIceServer[];
  callType?: CallMediaType;
  onLocalStream?: (stream: MediaStream) => void;
  onRemoteStream: (stream: MediaStream) => void;
  onIceCandidate: (candidate: RTCIceCandidate) => void;
  onConnectionStateChange: (state: RTCPeerConnectionState) => void;
  onIceConnectionStateChange?: (state: RTCIceConnectionState) => void;
  onIceRestartOffer?: (offer: RTCSessionDescriptionInit) => void;
  onMediaWarning?: (message: string) => void;
  onDiagnosticsUpdate?: (diag: WebRTCDiagnostics) => void;
}

export class WebRTCClient {
  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private options: WebRTCClientOptions;
  private callType: CallMediaType;
  private isMuted = false;
  private isCameraEnabled = false;
  private currentFacingMode: 'user' | 'environment' = 'user';
  private statsInterval: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private iceRestartAttempts = 0;
  private readonly maxIceRestartAttempts = 2;
  private lastBytesReceived = 0;
  private lastStatsTimestamp = 0;
  private iceCandidateQueue: RTCIceCandidateInit[] = [];
  private isClosed = false;

  constructor(options: WebRTCClientOptions) {
    this.options = options;
    this.callType = options.callType || 'audio';
  }

  async initializePeerConnection(overrideType?: CallMediaType): Promise<RTCPeerConnection> {
    this.close();
    this.isClosed = false;
    if (overrideType) this.callType = overrideType;

    this.pc = new RTCPeerConnection({
      iceServers: this.options.iceServers,
      iceCandidatePoolSize: 4,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });

    this.remoteStream = new MediaStream();

    this.pc.onicecandidate = (event) => {
      if (event.candidate && !this.isClosed) {
        this.options.onIceCandidate(event.candidate);
      }
    };

    this.pc.ontrack = (event) => {
      if (this.isClosed) return;
      if (event.streams && event.streams[0]) {
        this.remoteStream = event.streams[0];
        this.options.onRemoteStream(event.streams[0]);
      } else if (event.track && this.remoteStream) {
        if (!this.remoteStream.getTracks().some((t) => t.id === event.track.id)) {
          this.remoteStream.addTrack(event.track);
        }
        this.options.onRemoteStream(this.remoteStream);
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (!this.pc || this.isClosed) return;
      const state = this.pc.connectionState;
      this.options.onConnectionStateChange(state);

      if (state === 'connected') {
        this.iceRestartAttempts = 0;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
      } else if (state === 'disconnected') {
        this.scheduleIceRestart(2500);
      } else if (state === 'failed') {
        this.tryIceRestart();
      }
    };

    this.pc.oniceconnectionstatechange = () => {
      if (!this.pc || this.isClosed) return;
      const iceState = this.pc.iceConnectionState;
      this.options.onIceConnectionStateChange?.(iceState);
      if (iceState === 'connected' || iceState === 'completed') {
        this.iceRestartAttempts = 0;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
      } else if (iceState === 'failed') {
        this.tryIceRestart();
      }
    };

    // Acquire local microphone (and camera for video calls, with audio-only fallback)
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };

    try {
      if (this.callType === 'video') {
        try {
          this.localStream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: {
              facingMode: this.currentFacingMode,
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
          });
          this.isCameraEnabled = this.localStream.getVideoTracks().length > 0;
        } catch (videoErr: any) {
          this.options.onMediaWarning?.(
            `Camera unavailable (${videoErr?.name || 'permission denied'}). Continuing as audio-only call.`
          );
          this.localStream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
          this.callType = 'audio';
          this.isCameraEnabled = false;
        }
      } else {
        this.localStream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: false,
        });
        this.isCameraEnabled = false;
      }

      this.localStream.getTracks().forEach((track) => {
        if (this.pc && this.localStream) {
          this.pc.addTrack(track, this.localStream);
        }
      });

      this.options.onLocalStream?.(this.localStream);
    } catch (err: any) {
      this.close();
      throw new Error(
        `Microphone permission denied or device unavailable: ${err?.message || 'Unknown error'}`
      );
    }

    this.startDiagnostics();
    return this.pc;
  }

  private scheduleIceRestart(delayMs: number) {
    if (this.reconnectTimer || this.isClosed) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (
        this.pc &&
        !this.isClosed &&
        (this.pc.connectionState === 'disconnected' ||
          this.pc.iceConnectionState === 'disconnected')
      ) {
        this.tryIceRestart();
      }
    }, delayMs);
  }

  async tryIceRestart(): Promise<boolean> {
    if (!this.pc || this.isClosed || !this.options.onIceRestartOffer) return false;
    if (this.iceRestartAttempts >= this.maxIceRestartAttempts) return false;
    if (this.pc.signalingState !== 'stable') return false;

    this.iceRestartAttempts += 1;
    try {
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      this.options.onIceRestartOffer(offer);
      return true;
    } catch (err) {
      console.warn('[WebRTC] ICE restart failed:', err);
      return false;
    }
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    if (!this.pc) throw new Error('PeerConnection not initialized');
    const offer = await this.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: this.callType === 'video',
    });
    await this.pc.setLocalDescription(offer);
    return offer;
  }

  async handleOffer(offer: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
    if (!this.pc) throw new Error('PeerConnection not initialized');
    await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
    await this.drainIceCandidates();
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    return answer;
  }

  async handleAnswer(answer: RTCSessionDescriptionInit): Promise<void> {
    if (!this.pc) throw new Error('PeerConnection not initialized');
    if (this.pc.signalingState === 'have-local-offer') {
      await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
      await this.drainIceCandidates();
    }
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this.pc || this.isClosed) return;
    if (!this.pc.remoteDescription || !this.pc.remoteDescription.type) {
      this.iceCandidateQueue.push(candidate);
      return;
    }
    try {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn('[WebRTC] Failed to add ICE candidate:', err);
    }
  }

  private async drainIceCandidates(): Promise<void> {
    if (!this.pc || this.isClosed) return;
    const queued = this.iceCandidateQueue.splice(0, this.iceCandidateQueue.length);
    for (const candidate of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('[WebRTC] Failed to add queued ICE candidate:', err);
      }
    }
  }

  toggleMute(): boolean {
    if (!this.localStream) return this.isMuted;
    this.isMuted = !this.isMuted;
    this.localStream.getAudioTracks().forEach((track) => {
      track.enabled = !this.isMuted;
    });
    return this.isMuted;
  }

  toggleCamera(): boolean {
    if (!this.localStream) return false;
    const videoTracks = this.localStream.getVideoTracks();
    if (videoTracks.length === 0) return false;
    this.isCameraEnabled = !this.isCameraEnabled;
    videoTracks.forEach((track) => {
      track.enabled = this.isCameraEnabled;
    });
    return this.isCameraEnabled;
  }

  async switchCamera(): Promise<boolean> {
    if (!this.pc || !this.localStream) return false;
    const currentVideoTrack = this.localStream.getVideoTracks()[0];
    if (!currentVideoTrack) return false;

    const nextFacing: 'user' | 'environment' =
      this.currentFacingMode === 'user' ? 'environment' : 'user';

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      if (videoInputs.length < 2) {
        this.options.onMediaWarning?.('Only one camera detected on this device.');
        return false;
      }

      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: nextFacing },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      const newVideoTrack = nextStream.getVideoTracks()[0];
      newVideoTrack.enabled = this.isCameraEnabled;

      const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newVideoTrack);
      }

      this.localStream.removeTrack(currentVideoTrack);
      currentVideoTrack.stop();
      this.localStream.addTrack(newVideoTrack);
      this.currentFacingMode = nextFacing;
      this.options.onLocalStream?.(this.localStream);
      return true;
    } catch {
      // Fallback: pick next videoinput deviceId
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        const currentDeviceId = currentVideoTrack.getSettings().deviceId;
        const nextDevice = videoInputs.find((d) => d.deviceId !== currentDeviceId);
        if (!nextDevice) return false;

        const nextStream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: nextDevice.deviceId } },
          audio: false,
        });
        const newVideoTrack = nextStream.getVideoTracks()[0];
        newVideoTrack.enabled = this.isCameraEnabled;
        const sender = this.pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(newVideoTrack);

        this.localStream.removeTrack(currentVideoTrack);
        currentVideoTrack.stop();
        this.localStream.addTrack(newVideoTrack);
        this.currentFacingMode = nextFacing;
        this.options.onLocalStream?.(this.localStream);
        return true;
      } catch (err: any) {
        this.options.onMediaWarning?.(`Unable to switch camera: ${err?.message || 'Error'}`);
        return false;
      }
    }
  }

  getMutedState(): boolean {
    return this.isMuted;
  }

  getCameraEnabled(): boolean {
    return this.isCameraEnabled;
  }

  hasVideoTrack(): boolean {
    return Boolean(this.localStream && this.localStream.getVideoTracks().length > 0);
  }

  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  getCallType(): CallMediaType {
    return this.callType;
  }

  getConnectionState(): RTCPeerConnectionState | 'closed' {
    return this.pc ? this.pc.connectionState : 'closed';
  }

  private startDiagnostics() {
    this.statsInterval = setInterval(async () => {
      if (!this.pc || !this.options.onDiagnosticsUpdate || this.isClosed) return;
      try {
        const stats = await this.pc.getStats();
        let rttMs: number | null = null;
        let jitterMs: number | null = null;
        let packetsLost = 0;
        let packetsReceived = 0;
        let bytesReceived = 0;
        let selectedLocalId: string | null = null;
        let selectedRemoteId: string | null = null;
        let codecId: string | null = null;
        let videoResolution: string | null = null;
        let videoFps: number | null = null;

        const candidatesById = new Map<string, any>();
        const codecsById = new Map<string, string>();

        stats.forEach((report: any) => {
          if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
            candidatesById.set(report.id, report);
          }
          if (report.type === 'codec' && report.mimeType) {
            codecsById.set(report.id, report.mimeType);
          }
          if (
            report.type === 'transport' &&
            report.selectedCandidatePairId
          ) {
            const pair = stats.get(report.selectedCandidatePairId);
            if (pair) {
              selectedLocalId = pair.localCandidateId || selectedLocalId;
              selectedRemoteId = pair.remoteCandidateId || selectedRemoteId;
              if (pair.currentRoundTripTime !== undefined) {
                rttMs = Math.round(pair.currentRoundTripTime * 1000);
              }
            }
          }
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated) {
            selectedLocalId = report.localCandidateId || selectedLocalId;
            selectedRemoteId = report.remoteCandidateId || selectedRemoteId;
            if (report.currentRoundTripTime !== undefined) {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            }
          }
          if (report.type === 'inbound-rtp' && report.kind === 'audio') {
            if (report.jitter !== undefined) jitterMs = Math.round(report.jitter * 1000);
            if (report.packetsLost !== undefined) packetsLost += report.packetsLost;
            if (report.packetsReceived !== undefined) packetsReceived += report.packetsReceived;
            if (report.bytesReceived !== undefined) bytesReceived += report.bytesReceived;
            if (report.codecId) codecId = report.codecId;
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            if (report.bytesReceived !== undefined) bytesReceived += report.bytesReceived;
            if (report.frameWidth && report.frameHeight) {
              videoResolution = `${report.frameWidth}x${report.frameHeight}`;
            }
            if (report.framesPerSecond !== undefined) {
              videoFps = Math.round(report.framesPerSecond);
            }
          }
        });

        const localCand = selectedLocalId ? candidatesById.get(selectedLocalId) : null;
        const remoteCand = selectedRemoteId ? candidatesById.get(selectedRemoteId) : null;
        const rawCodec = (codecId && codecsById.get(codecId)) || 'audio/opus';

        const now = Date.now();
        let bitrateKbps = 0;
        if (this.lastStatsTimestamp > 0 && bytesReceived >= this.lastBytesReceived) {
          const deltaSec = (now - this.lastStatsTimestamp) / 1000;
          if (deltaSec > 0) {
            bitrateKbps = Math.round(((bytesReceived - this.lastBytesReceived) * 8) / (deltaSec * 1000));
          }
        }
        this.lastBytesReceived = bytesReceived;
        this.lastStatsTimestamp = now;

        const totalPackets = packetsReceived + packetsLost;
        const packetLossPercent =
          totalPackets > 0 ? Math.round((packetsLost / totalPackets) * 100) : 0;

        this.options.onDiagnosticsUpdate({
          connectionState: this.pc.connectionState,
          iceConnectionState: this.pc.iceConnectionState,
          iceGatheringState: this.pc.iceGatheringState,
          rttMs,
          jitterMs,
          packetsLost,
          packetLossPercent,
          bitrateKbps,
          localCandidateType: localCand?.candidateType || 'unknown',
          remoteCandidateType: remoteCand?.candidateType || 'unknown',
          codec: rawCodec.replace(/^audio\//i, '').toUpperCase(),
          videoResolution,
          videoFps,
        });
      } catch {
        // Ignore transient getStats errors during teardown
      }
    }, 2000);
  }

  close() {
    this.isClosed = true;
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
      this.statsInterval = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => track.stop());
      this.localStream = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.remoteStream = null;
    this.isMuted = false;
    this.isCameraEnabled = false;
    this.iceRestartAttempts = 0;
    this.lastBytesReceived = 0;
    this.lastStatsTimestamp = 0;
    this.iceCandidateQueue = [];
  }
}
