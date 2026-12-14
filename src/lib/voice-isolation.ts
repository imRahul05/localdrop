export interface VoiceIsolationPipeline {
  processedTrack: MediaStreamTrack;
  destroy: () => void;
}

let cachedWasmBinary: ArrayBuffer | null = null;

export function isVoiceIsolationSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof AudioContext !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined'
  );
}

export async function createVoiceIsolationPipeline(
  rawAudioTrack: MediaStreamTrack,
): Promise<VoiceIsolationPipeline> {
  if (!isVoiceIsolationSupported()) {
    throw new Error('AI Voice Isolation is not supported in this browser.');
  }

  const { loadRnnoise, RnnoiseWorkletNode } = await import(
    '@sapphi-red/web-noise-suppressor'
  );

  const audioContext = new AudioContext({ sampleRate: 48_000 });
  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  if (!cachedWasmBinary) {
    cachedWasmBinary = await loadRnnoise({
      url: '/audio/rnnoise.wasm',
      simdUrl: '/audio/rnnoise_simd.wasm',
    });
  }

  await audioContext.audioWorklet.addModule('/audio/rnnoise-worklet.js');

  const sourceStream = new MediaStream([rawAudioTrack]);
  const sourceNode = audioContext.createMediaStreamSource(sourceStream);
  const rnnoiseNode = new RnnoiseWorkletNode(audioContext, {
    maxChannels: 1,
    wasmBinary: cachedWasmBinary.slice(0),
  });
  const destination = audioContext.createMediaStreamDestination();

  sourceNode.connect(rnnoiseNode);
  rnnoiseNode.connect(destination);

  const processedTrack = destination.stream.getAudioTracks()[0];
  if (!processedTrack) {
    rnnoiseNode.destroy();
    void audioContext.close();
    throw new Error('Failed to initialize isolated audio output.');
  }

  processedTrack.enabled = rawAudioTrack.enabled;

  return {
    processedTrack,
    destroy(): void {
      try {
        sourceNode.disconnect();
        rnnoiseNode.disconnect();
        rnnoiseNode.destroy();
      } catch {
        // Ignore teardown errors if context already closed.
      }
      processedTrack.stop();
      void audioContext.close().catch(() => undefined);
    },
  };
}
