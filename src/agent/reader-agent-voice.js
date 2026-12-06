// 语音输入 for Kanshan's chat: records the microphone and hands back a short
// 16 kHz mono WAV clip (base64) for the server to send to Doubao.
(() => {
  'use strict';

  const RATE = 16000;
  const Context = window.AudioContext || window.webkitAudioContext;

  function supported() {
    return !!(Context && navigator.mediaDevices?.getUserMedia && window.isSecureContext !== false);
  }

  // Average neighbouring samples down to 16 kHz.
  function downsample(chunks, from) {
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const input = new Float32Array(total);
    let offset = 0;
    for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.length; }
    if (from <= RATE) return input;
    const ratio = from / RATE, output = new Float32Array(Math.floor(total / ratio));
    for (let i = 0; i < output.length; i++) {
      const start = Math.floor(i * ratio), end = Math.min(total, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      output[i] = end > start ? sum / (end - start) : 0;
    }
    return output;
  }

  function wav(samples, rate) {
    const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const text = (at, value) => { for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); };
    text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
    text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    text(36, 'data'); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Uint8Array(view.buffer);
  }

  function base64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  // Starts recording. Resolves to {stop() → Promise<{audio, seconds}>, cancel()}.
  async function start({onLevel} = {}) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true},
    });
    const context = new Context();
    const source = context.createMediaStreamSource(stream);
    const processor = context.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    let closed = false;
    processor.onaudioprocess = event => {
      if (closed) return;
      const samples = event.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(samples));
      if (onLevel) {
        let peak = 0;
        for (let i = 0; i < samples.length; i += 16) peak = Math.max(peak, Math.abs(samples[i]));
        onLevel(peak);
      }
    };
    source.connect(processor);
    processor.connect(context.destination);
    if (context.state === 'suspended') await context.resume().catch(() => {});
    const close = () => {
      if (closed) return;
      closed = true;
      processor.disconnect();
      source.disconnect();
      for (const track of stream.getTracks()) track.stop();
      context.close().catch(() => {});
    };
    return {
      async stop() {
        const rate = context.sampleRate;
        close();
        const samples = downsample(chunks, rate);
        const outRate = rate <= RATE ? rate : RATE;
        return {audio: base64(wav(samples, outRate)), seconds: samples.length / outRate};
      },
      cancel: close,
    };
  }

  window.KanshanVoice = {supported, start, wav, downsample};
})();
