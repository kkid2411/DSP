let currentAudioData = null;
let currentFilename = null;
let originalData = null;
let lastProcessedUrl = null;
let preOriginalData = null;
let preOriginalUrl = null;
let preOriginalEqGains = null;
let eqChangedDuringOriginal = false;
let eqGains = [0, 0, 0, 0, 0, 0, 0, 0, 0];
const EQ_FREQS = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const PLAYLIST_STORAGE_KEY = "ncn_playlist";
let playlist = [];
let currentPlaylistId = null;
let currentPosition = 0;
let isDragging = false;
let isDraggingEQ = false;
let draggingEQIndex = -1;
let isPlaying = false;
let autoEQEnabled = false;
let originalMode = false;
let audioElement = null;
let seekbarUpdateInterval = null;
let fftUpdateInterval = null;
let loadingCount = 0;
let modeLabel = "None";
let eqResponseTimeout = null;
let lastEqResponse = null;

async function refreshEQResponse() {
  if (!eqCurveCtx) return;

  try {
    const res = await fetch("/api/audio/eq-response", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eq_gains: eqGains,
        sr: currentAudioData?.sample_rate || 44100,
        q: 1.0,
      }),
    });
    const data = await res.json();
    if (data.success && data.freqs_hz && data.mag_db) {
      lastEqResponse = data;
      drawEQResponse(eqCurveCtx, data.freqs_hz, data.mag_db);
    }
  } catch (error) {
    console.error("EQ response error:", error);
  }
}

function scheduleEQResponse() {
  clearTimeout(eqResponseTimeout);
  eqResponseTimeout = setTimeout(refreshEQResponse, 200);
}

function setLoading(isLoading, message = "Processing...") {
  const overlay = document.getElementById("loadingOverlay");
  const textEl = overlay ? overlay.querySelector(".loading-text") : null;
  if (!overlay) return;

  if (isLoading) {
    loadingCount += 1;
    if (textEl) textEl.textContent = message;
    overlay.classList.remove("hidden");
  } else {
    loadingCount = Math.max(0, loadingCount - 1);
    if (loadingCount === 0) {
      overlay.classList.add("hidden");
    }
  }
}

let audioContext = null;
let analyserNode = null;
let audioSource = null;
let spectrogramData = null;

let waveformCtx = null;
let fftCtx = null;
let spectrogramCtx = null;
let eqCurveCtx = null;
function initCanvas(id) {
  const canvas = document.getElementById(id);
  if (!canvas) return null;
  const parent = canvas.parentElement;

  function resize() {
    const { width, height } = parent.getBoundingClientRect();
    canvas.width = width * window.devicePixelRatio;
    canvas.height = height * window.devicePixelRatio;
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(
      window.devicePixelRatio,
      0,
      0,
      window.devicePixelRatio,
      0,
      0
    );
    return ctx;
  }

  window.addEventListener("resize", resize);
  return resize();
}

function setModeLabel(modeText) {
  modeLabel = modeText;
  const modeEl = document.querySelector(
    ".autoeq-panel .panel-row:nth-child(2) .value"
  );
  if (modeEl) modeEl.textContent = modeText;
}

function pickRandomMode() {
  const candidates = ["Music", "Vocal", "Podcast", "EDM", "Rock", "Classical"];
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function cloneData(obj) {
  if (!obj) return null;
  try {
    return JSON.parse(JSON.stringify(obj));
  } catch (e) {
    return null;
  }
}

function randomEqGains() {
  const min = -8;
  const max = 8;
  return EQ_FREQS.map(() => {
    const r = Math.random() * (max - min) + min;
    return Math.round(r * 10) / 10;
  });
}

async function suggestEQFromModel() {
  if (!currentFilename) {
    console.warn("No audio file loaded, using random EQ");
    return randomEqGains();
  }

  try {
    const res = await fetch("/api/audio/suggest-eq", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: currentFilename,
      }),
    });

    const data = await res.json();
    if (data.success && data.eq_gains && data.eq_gains.length === 9) {
      console.log("EQ suggested by ML model:", data.eq_gains);
      return data.eq_gains;
    } else {
      console.warn("EQ suggestion failed, using random EQ:", data.error);
      return randomEqGains();
    }
  } catch (error) {
    console.error("Error suggesting EQ from model:", error);
    return randomEqGains();
  }
}

function setOriginalToggle(isOn) {
  originalMode = isOn;
  const originalToggle = document.getElementById("originalToggle");
  if (originalToggle) {
    originalToggle.checked = isOn;
  }
  if (isOn) {
    preOriginalEqGains = [...eqGains];
    preOriginalData = cloneData(currentAudioData);
    preOriginalUrl = lastProcessedUrl || null;
    eqChangedDuringOriginal = false;
  }
}

function applyOriginalCharts() {
  if (!originalData) return;

  if (waveformCtx && originalData.waveform) {
    drawWaveform(
      waveformCtx,
      originalData.waveform.data,
      originalData.waveform.time,
      originalData.duration || 1
    );
  }

  if (fftCtx && originalData.fft) {
    drawFFT(
      fftCtx,
      originalData.fft.frequencies,
      originalData.fft.magnitude_db
    );
  }
  if (originalData.duration) {
    updateTimelineLabels(originalData.duration);
  }
}

function drawOriginalOverlay() {
  if (!originalData) return;

  if (waveformCtx && originalData.waveform && currentAudioData?.waveform) {
    drawWaveform(
      waveformCtx,
      currentAudioData.waveform.data,
      currentAudioData.waveform.time,
      currentAudioData.duration || 1,
      "#4fb4ff",
      false
    );

    drawWaveform(
      waveformCtx,
      originalData.waveform.data,
      originalData.waveform.time,
      originalData.duration || 1,
      "#ffd700",
      true
    );
  }

  if (fftCtx && originalData.fft && currentAudioData?.fft) {
    drawFFT(
      fftCtx,
      currentAudioData.fft.frequencies,
      currentAudioData.fft.magnitude_db,
      false
    );

    drawFFT(
      fftCtx,
      originalData.fft.frequencies,
      originalData.fft.magnitude_db,
      true,
      "#ffd700"
    );
  }
}

function applyProcessedCharts(source = null) {
  const data = source || currentAudioData;
  if (!data) return;
  const duration = data.duration || 1;
  if (waveformCtx && data.waveform) {
    drawWaveform(waveformCtx, data.waveform.data, data.waveform.time, duration);
  }
  if (fftCtx && data.fft) {
    drawFFT(fftCtx, data.fft.frequencies, data.fft.magnitude_db);
  }
  if (duration) {
    updateTimelineLabels(duration);
  }

  if (originalMode && originalData) {
    drawOriginalOverlay();
  }
}

async function toggleOriginalMode(on) {
  if (originalMode === on) return;

  setOriginalToggle(on);

  if (on) {
    if (originalData && currentAudioData) {
      drawOriginalOverlay();
    }
  } else {
    applyProcessedCharts();
  }
}

function drawWaveform(
  ctx,
  data,
  time,
  duration,
  color = "#4fb4ff",
  isOverlay = false
) {
  if (!ctx || !data || data.length === 0) return;

  const canvas = ctx.canvas;
  const logicalWidth = canvas.width / window.devicePixelRatio;
  const logicalHeight = canvas.height / window.devicePixelRatio;

  if (!isOverlay) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  const padding = 12;
  const plotWidth = logicalWidth - padding * 2;
  const plotHeight = logicalHeight - padding * 2 - 12;

  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;

  const centerY = padding + plotHeight * 0.5;
  const maxAmp = Math.max(...data.map(Math.abs));

  const scale = (plotHeight * 0.45) / (maxAmp || 1);

  const firstX = Math.max(padding, Math.min(logicalWidth - padding, padding));
  ctx.moveTo(firstX, centerY);

  for (let i = 0; i < data.length; i++) {
    const x = padding + (time[i] / duration) * plotWidth;
    const y = centerY - data[i] * scale;

    const clampedX = Math.max(padding, Math.min(logicalWidth - padding, x));
    const clampedY = Math.max(padding, Math.min(padding + plotHeight, y));
    ctx.lineTo(clampedX, clampedY);
  }
  ctx.stroke();

  if (!isOverlay) {
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;

    ctx.beginPath();
    ctx.moveTo(padding, centerY);
    ctx.lineTo(padding + plotWidth, centerY);
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = "10px system-ui";
    ctx.textAlign = "left";
    ctx.fillText("+1", padding, padding + 10);
    ctx.fillText("0", padding, centerY - 2);
    ctx.fillText("-1", padding, padding + plotHeight - 2);

    const ticks = 6;
    ctx.textAlign = "center";
    for (let i = 0; i < ticks; i++) {
      const ratio = i / (ticks - 1);
      const x = padding + ratio * plotWidth;
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.moveTo(x, padding + plotHeight);
      ctx.lineTo(x, padding + plotHeight + 4);
      ctx.stroke();
      const t = ratio * duration;
      ctx.fillText(formatTime(t), x, padding + plotHeight + 12);
    }
  }
}

function drawFFT(
  ctx,
  frequencies,
  magnitude_db,
  isOverlay = false,
  overlayColor = null
) {
  if (!ctx || !frequencies || frequencies.length === 0) return;

  const canvas = ctx.canvas;
  const logicalWidth = canvas.width / window.devicePixelRatio;
  const logicalHeight = canvas.height / window.devicePixelRatio;

  if (!isOverlay) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  const padding = 12;
  const plotWidth = logicalWidth - padding * 2;
  const plotHeight = logicalHeight - padding * 2 - 12;

  const bars = frequencies.length;
  const barWidth = plotWidth / bars;
  const minDb = -120;
  const maxDb = 20;
  const dbRange = maxDb - minDb;

  for (let i = 0; i < bars; i++) {
    const db = magnitude_db[i];
    const normalized = (db - minDb) / dbRange;
    const amp = Math.max(0, Math.min(1, normalized)) * plotHeight;
    const x = padding + i * barWidth;
    const y = padding + plotHeight - amp;

    if (isOverlay && overlayColor) {
      ctx.fillStyle = overlayColor;
    } else {
      const grad = ctx.createLinearGradient(0, y, 0, padding + plotHeight);
      grad.addColorStop(0, "#4a90ff");
      grad.addColorStop(1, "#7f5cff");
      ctx.fillStyle = grad;
    }

    const barW = Math.min(barWidth * 0.7, plotWidth - (x - padding));
    const barH = Math.min(amp, padding + plotHeight - y);
    if (barW > 0 && barH > 0) {
      ctx.fillRect(x, y, barW, barH);
    }
  }

  if (!isOverlay) {
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1;

    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding + plotWidth, padding);
    ctx.stroke();

    const yMid = padding + (1 - Math.abs(-60 - minDb) / dbRange) * plotHeight;
    ctx.beginPath();
    ctx.moveTo(padding, yMid);
    ctx.lineTo(padding + plotWidth, yMid);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(padding, padding + plotHeight);
    ctx.lineTo(padding + plotWidth, padding + plotHeight);
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = "10px system-ui";
    ctx.textAlign = "left";
    ctx.fillText("0 dB", padding, padding - 2);
    ctx.fillText("-60", padding, yMid - 2);
    ctx.fillText("-120", padding, padding + plotHeight - 2);

    const minFreq = frequencies[0] || 0;
    const maxFreq = frequencies[frequencies.length - 1] || 22050;
    ctx.textAlign = "center";
    const ticks = 6;
    for (let i = 0; i < ticks; i++) {
      const ratio = i / (ticks - 1);
      const freq = minFreq + ratio * (maxFreq - minFreq);
      const x = padding + ratio * plotWidth;
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.moveTo(x, padding + plotHeight);
      ctx.lineTo(x, padding + plotHeight + 4);
      ctx.stroke();
      ctx.fillText(formatFrequency(freq), x, padding + plotHeight + 12);
    }
  }
}

function drawFFTRealTime(ctx, analyser) {
  if (!ctx || !analyser) return;

  const canvas = ctx.canvas;
  const logicalWidth = canvas.width / window.devicePixelRatio;
  const logicalHeight = canvas.height / window.devicePixelRatio;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const padding = 2;
  const plotWidth = logicalWidth - padding * 2;
  const plotHeight = logicalHeight - padding * 2;

  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);
  analyser.getByteFrequencyData(dataArray);

  const barWidth = plotWidth / bufferLength;
  const minDb = -120;
  const maxDb = 20;
  const dbRange = maxDb - minDb;

  for (let i = 0; i < bufferLength; i++) {
    const value = dataArray[i];
    const normalized = value / 255;
    const db = minDb + normalized * dbRange;

    const normalizedAmp = (db - minDb) / dbRange;
    const amp = Math.max(0, Math.min(1, normalizedAmp)) * plotHeight;
    const x = padding + i * barWidth;
    const y = padding + plotHeight - amp;

    const grad = ctx.createLinearGradient(0, y, 0, padding + plotHeight);
    grad.addColorStop(0, "#4a90ff");
    grad.addColorStop(1, "#7f5cff");
    ctx.fillStyle = grad;

    const barW = Math.min(barWidth * 0.7, plotWidth - (x - padding));
    const barH = Math.min(amp, padding + plotHeight - y);
    if (barW > 0 && barH > 0) {
      ctx.fillRect(x, y, barW, barH);
    }
  }

  if (originalMode && originalData?.fft) {
    drawFFTRealTimeOverlay(
      ctx,
      originalData.fft.frequencies,
      originalData.fft.magnitude_db,
      padding,
      plotWidth,
      plotHeight,
      bufferLength
    );
  }
}

function drawFFTRealTimeOverlay(
  ctx,
  frequencies,
  magnitude_db,
  padding,
  plotWidth,
  plotHeight,
  realTimeBins
) {
  if (!ctx || !frequencies || frequencies.length === 0 || !realTimeBins) return;

  const minDb = -120;
  const maxDb = 20;
  const dbRange = maxDb - minDb;
  const barWidth = plotWidth / realTimeBins;

  const sampleRate =
    audioContext?.sampleRate || currentAudioData?.sample_rate || 44100;
  const nyquist = sampleRate / 2;

  ctx.fillStyle = "#ffd700";

  for (let i = 0; i < realTimeBins; i++) {
    const freq = (i / realTimeBins) * nyquist;

    let closestIdx = 0;
    let minDiff = Math.abs(frequencies[0] - freq);
    for (let j = 1; j < frequencies.length; j++) {
      const diff = Math.abs(frequencies[j] - freq);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = j;
      }
    }

    const db = magnitude_db[closestIdx];
    const normalized = (db - minDb) / dbRange;
    const amp = Math.max(0, Math.min(1, normalized)) * plotHeight;
    const x = padding + i * barWidth;
    const y = padding + plotHeight - amp;

    const barW = Math.min(barWidth * 0.7, plotWidth - (x - padding));
    const barH = Math.min(amp, padding + plotHeight - y);
    if (barW > 0 && barH > 0) {
      ctx.fillRect(x, y, barW, barH);
    }
  }
}

function formatFrequency(hz) {
  if (hz >= 1000) {
    return `${(hz / 1000).toFixed(1)}k`;
  }
  return `${Math.round(hz)}`;
}

function drawSpectrogram(ctx, data, frequencies, times, currentTime = null) {
  if (!ctx || !data || data.length === 0) return;

  const canvas = ctx.canvas;
  const logicalWidth = canvas.width / window.devicePixelRatio;
  const logicalHeight = canvas.height / window.devicePixelRatio;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const freqBins = data.length;
  const timeFrames = data[0].length;
  const cellWidth = logicalWidth / timeFrames;
  const cellHeight = logicalHeight / freqBins;

  const leftMargin = 0;
  const bottomMargin = 0;
  const plotWidth = logicalWidth;
  const plotHeight = logicalHeight;
  const plotCellWidth = plotWidth / timeFrames;
  const plotCellHeight = plotHeight / freqBins;

  const minDb = -80;
  const maxDb = 0;

  for (let f = 0; f < freqBins; f++) {
    for (let t = 0; t < timeFrames; t++) {
      const db = data[f][t];
      const normalized = Math.max(
        0,
        Math.min(1, (db - minDb) / (maxDb - minDb))
      );

      let r, g, b;
      if (normalized < 0.5) {
        r = 255;
        g = 159 + normalized * 96;
        b = 74;
      } else {
        r = 255 - (normalized - 0.5) * 255;
        g = 74;
        b = 255;
      }

      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      const x = t * plotCellWidth;
      const y = (freqBins - f - 1) * plotCellHeight;

      const cellW = Math.min(plotCellWidth, logicalWidth - x);
      const cellH = Math.min(plotCellHeight, logicalHeight - y);
      if (
        cellW > 0 &&
        cellH > 0 &&
        x >= 0 &&
        y >= 0 &&
        x + cellW <= logicalWidth &&
        y + cellH <= logicalHeight
      ) {
        ctx.fillRect(x, y, cellW, cellH);
      }
    }
  }

  if (currentTime !== null && times && times.length > 0) {
    const duration = times[times.length - 1];
    if (duration > 0) {
      const position = currentTime / duration;
      const xPos = position * plotWidth;

      const clampedX = Math.max(0, Math.min(logicalWidth, xPos));

      ctx.strokeStyle = "#ff4a88";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(clampedX, 0);
      ctx.lineTo(clampedX, logicalHeight);
      ctx.stroke();
    }
  }
}

function formatFrequency(freq) {
  if (freq >= 1000) {
    return freq / 1000 + "k";
  }
  return freq.toString();
}

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function updateFFTLabels(frequencies) {
  const labelsContainer = document.querySelector(".fft-labels");
  if (!labelsContainer) return;

  labelsContainer.innerHTML = "";

  const span0 = document.createElement("span");
  span0.textContent = "0";
  labelsContainer.appendChild(span0);

  EQ_FREQS.forEach((freq) => {
    const span = document.createElement("span");
    span.textContent = formatFrequency(freq);
    labelsContainer.appendChild(span);
  });
}

function updateSpectrogramLabels(times) {
  const labelsContainer = document.querySelector(".spectrogram-labels");
  if (!labelsContainer || !times || times.length === 0) return;

  labelsContainer.innerHTML = "";

  const duration = times[times.length - 1];

  const numLabels = 6;
  for (let i = 0; i < numLabels; i++) {
    const span = document.createElement("span");

    const time = (i / (numLabels - 1)) * duration;
    span.textContent = formatTime(time);
    labelsContainer.appendChild(span);
  }
}

function updateEQCurveLabels() {
  const labelsContainer = document.querySelector(".eq-curve-labels");
  if (!labelsContainer) return;

  labelsContainer.innerHTML = "";

  EQ_FREQS.forEach((freq) => {
    const span = document.createElement("span");
    span.textContent = formatFrequency(freq);
    labelsContainer.appendChild(span);
  });
}

function drawEQResponse(ctx, freqs, magDb) {
  if (!ctx || !freqs || !freqs.length || !magDb || !magDb.length) return;

  const canvas = ctx.canvas;
  const logicalWidth = canvas.width / window.devicePixelRatio;
  const logicalHeight = canvas.height / window.devicePixelRatio;
  const padding = 12;
  const plotWidth = logicalWidth - padding * 2;
  const plotHeight = logicalHeight - padding * 2 - 12;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const minDb = -12;
  const maxDb = 12;
  const dbRange = maxDb - minDb;

  const minFreq = 20;
  const maxFreq = freqs[freqs.length - 1] || 20000;
  const logMin = Math.log10(minFreq);
  const logMax = Math.log10(maxFreq);

  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  const gridDb = [12, 0, -12];
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.font = "10px system-ui";
  ctx.textAlign = "left";
  gridDb.forEach((db) => {
    const yNorm = (db - minDb) / dbRange;
    const y = padding + (1 - yNorm) * plotHeight;
    ctx.beginPath();
    ctx.moveTo(padding, y);
    ctx.lineTo(padding + plotWidth, y);
    ctx.stroke();
    ctx.fillText(`${db} dB`, padding, y - 2);
  });

  ctx.strokeStyle = "#4fb4ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < freqs.length; i++) {
    const f = Math.max(minFreq, freqs[i]);
    const xNorm = (Math.log10(f) - logMin) / (logMax - logMin);
    const x = padding + xNorm * plotWidth;

    const db = Math.max(minDb, Math.min(maxDb, magDb[i]));
    const yNorm = (db - minDb) / dbRange;
    const y = padding + (1 - yNorm) * plotHeight;

    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.textAlign = "center";
  const tickFreqs = [63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  tickFreqs.forEach((f) => {
    if (f < minFreq || f > maxFreq) return;
    const x =
      padding + ((Math.log10(f) - logMin) / (logMax - logMin)) * plotWidth;
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.beginPath();
    ctx.moveTo(x, padding + plotHeight);
    ctx.lineTo(x, padding + plotHeight + 4);
    ctx.stroke();
    ctx.fillText(formatFrequency(f), x, padding + plotHeight + 12);
  });
}

async function uploadAudio(file) {
  const formData = new FormData();
  formData.append("file", file);

  setLoading(true, "Uploading...");
  try {
    const res = await fetch("/api/audio/upload", {
      method: "POST",
      body: formData,
    });

    const data = await res.json();
    if (data.success) {
      if (!originalData || originalData.filename !== currentFilename) {
        const durationGuess =
          currentAudioData?.duration ||
          data.spectrogram?.times?.[data.spectrogram.times.length - 1] ||
          0;
        originalData = {
          filename: currentFilename,
          duration: durationGuess,
          sample_rate: currentAudioData?.sample_rate,
          waveform: currentAudioData?.waveform,
        };
      }
      currentFilename = data.filename;
      currentAudioData = data;

      const detectedMode = data.detected_mode || pickRandomMode();
      setModeLabel(detectedMode);

      originalData = {
        filename: data.filename,
        duration: data.duration,
        sample_rate: data.sample_rate,
        waveform: data.waveform,
      };
      setOriginalToggle(false);

      const trackName = document.querySelector(".track-name");
      if (trackName) trackName.textContent = data.filename;

      if (waveformCtx) {
        drawWaveform(
          waveformCtx,
          data.waveform.data,
          data.waveform.time,
          data.duration
        );
      }

      currentPosition = 0;
      updateSeekbar(0);

      if (audioElement) {
        audioElement.pause();
        audioElement.src = "";
      }
      isPlaying = false;
      togglePlayPauseIcon();

      if (seekbarUpdateInterval) {
        clearInterval(seekbarUpdateInterval);
        seekbarUpdateInterval = null;
      }

      if (fftUpdateInterval) {
        clearInterval(fftUpdateInterval);
        fftUpdateInterval = null;
      }

      if (audioSource) {
        audioSource.disconnect();
        audioSource = null;
      }
      analyserNode = null;

      updateTimelineLabels(data.duration);

      eqGains = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      updateEQBarsUI();
      scheduleEQResponse();

      await analyzeAudio();
    } else {
      alert("Error: " + data.error);
    }
  } catch (error) {
    alert("Upload error: " + error.message);
  } finally {
    setLoading(false);
  }
}

function applyEQGains(gains) {
  if (!Array.isArray(gains) || gains.length !== eqGains.length) return;
  eqGains = [...gains];
  updateEQBarsUI();
  scheduleEQResponse();
}

function loadPlaylistFromStorage() {
  try {
    const raw = localStorage.getItem(PLAYLIST_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];

    let changed = false;
    const normalized = parsed.map((item) => {
      if (item.id) return item;
      changed = true;
      return {
        ...item,
        id: generatePlaylistId(item.filename || "track"),
      };
    });

    if (changed) {
      localStorage.setItem(PLAYLIST_STORAGE_KEY, JSON.stringify(normalized));
    }

    return normalized;
  } catch (e) {
    console.error("Cannot load playlist from storage:", e);
    return [];
  }
}

function savePlaylistToStorage() {
  try {
    localStorage.setItem(PLAYLIST_STORAGE_KEY, JSON.stringify(playlist));
  } catch (e) {
    console.error("Cannot save playlist to storage:", e);
  }
}

function renderPlaylistUI(activeId = null) {
  const listEl = document.querySelector(".playlist-list");
  if (!listEl) return;

  listEl.innerHTML = "";

  if (!playlist.length) {
    const empty = document.createElement("div");
    empty.className = "playlist-empty";
    empty.textContent = "Chưa có bài hát nào";
    listEl.appendChild(empty);
    return;
  }

  playlist.forEach((item) => {
    const itemEl = document.createElement("div");
    itemEl.className = "playlist-item";

    if (
      (activeId && item.id && item.id === activeId) ||
      (!activeId && currentFilename && item.filename === currentFilename)
    ) {
      itemEl.classList.add("active");
    }

    const icon = document.createElement("div");
    icon.className = "icon play";

    const info = document.createElement("div");
    info.className = "info";

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = item.name || item.filename || "Unknown";

    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = item.tag || "Custom";

    info.appendChild(name);
    info.appendChild(tag);
    itemEl.appendChild(icon);
    itemEl.appendChild(info);

    itemEl.addEventListener("click", async () => {
      await loadPlaylistItem(item);
      renderPlaylistUI(item.id || item.filename);
    });

    listEl.appendChild(itemEl);
  });
}

function generatePlaylistId(filename) {
  const suffix = Math.random().toString(16).slice(2, 8);
  return `${filename || "track"}-${Date.now()}-${suffix}`;
}

function addCurrentTrackToPlaylist() {
  if (!currentFilename) {
    alert("Bạn cần mở một file audio trước khi thêm vào playlist.");
    return;
  }

  const newItem = {
    id: generatePlaylistId(currentFilename),
    filename: currentFilename,
    name: currentAudioData?.filename || currentFilename,
    tag: currentAudioData?.tag || "Custom",
    eqGains: [...eqGains],
    detectedMode: modeLabel || "None",
  };
  playlist.push(newItem);
  currentPlaylistId = newItem.id;
  savePlaylistToStorage();

  renderPlaylistUI(currentPlaylistId);
}

async function loadPlaylistItem(item) {
  if (!item || !item.filename) return;

  currentPlaylistId = item.id || item.filename;
  currentFilename = item.filename;
  originalData = null;
  setOriginalToggle(false);
  currentAudioData = currentAudioData || {};
  currentAudioData.filename = item.filename;
  currentAudioData.name = item.name || item.filename;
  currentAudioData.tag = item.tag || "Custom";
  setModeLabel(item.detectedMode || pickRandomMode());

  const trackName = document.querySelector(".track-name");
  if (trackName) trackName.textContent = currentAudioData.name;
  setModeLabel(item.detectedMode || pickRandomMode());

  if (audioElement) {
    audioElement.pause();
  }
  isPlaying = false;
  togglePlayPauseIcon();
  currentPosition = 0;
  updateSeekbar(0);
  if (seekbarUpdateInterval) {
    clearInterval(seekbarUpdateInterval);
    seekbarUpdateInterval = null;
  }
  if (fftUpdateInterval) {
    clearInterval(fftUpdateInterval);
    fftUpdateInterval = null;
  }

  if (item.eqGains && Array.isArray(item.eqGains)) {
    applyEQGains(item.eqGains);
  } else {
    applyEQGains(eqGains);
  }

  await analyzeAudio();
  await processEQ();
  await loadAudioWithEQ();
  scheduleEQResponse();
}

async function analyzeAudio() {
  if (!currentFilename) return;

  setLoading(true, "Analyzing audio...");
  try {
    const res = await fetch("/api/audio/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: currentFilename }),
    });

    const data = await res.json();
    if (data.success) {
      if (data.fft) {
        if (!currentAudioData) currentAudioData = {};
        currentAudioData.fft = data.fft;
        if (
          originalData &&
          originalData.filename === currentFilename &&
          !originalData.fft
        ) {
          originalData.fft = data.fft;
        }
      }

      if (fftCtx && data.fft && !isPlaying) {
        drawFFT(fftCtx, data.fft.frequencies, data.fft.magnitude_db);

        if (originalMode && originalData?.fft) {
          drawFFT(
            fftCtx,
            originalData.fft.frequencies,
            originalData.fft.magnitude_db,
            true,
            "#ffd700"
          );
        }

        updateFFTLabels(data.fft.frequencies);
      }

      if (spectrogramCtx && data.spectrogram) {
        spectrogramData = data.spectrogram;
        drawSpectrogram(
          spectrogramCtx,
          data.spectrogram.data,
          data.spectrogram.frequencies,
          data.spectrogram.times,
          null
        );

        updateSpectrogramLabels(data.spectrogram.times);
        if (
          originalData &&
          originalData.filename === currentFilename &&
          !originalData.spectrogram
        ) {
          originalData.spectrogram = data.spectrogram;
        }
      }
    }
  } catch (error) {
    console.error("Analyze error:", error);
  } finally {
    setLoading(false);
  }
}

async function processEQ() {
  if (!currentFilename) return;

  setLoading(true, "Processing EQ...");
  try {
    const res = await fetch("/api/audio/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: currentFilename,
        eq_gains: eqGains,
      }),
    });

    const data = await res.json();
    if (data.success) {
      let duration = currentAudioData?.duration || 0;
      if (
        data.waveform &&
        Array.isArray(data.waveform.time) &&
        data.waveform.time.length
      ) {
        const lastTime = data.waveform.time[data.waveform.time.length - 1] || 0;
        if (lastTime) {
          duration = Math.max(duration, lastTime);
          if (!currentAudioData) currentAudioData = {};
          currentAudioData.duration = duration;
          updateTimelineLabels(duration);
        }
      }

      if (waveformCtx && data.waveform) {
        const waveformDuration = duration || 1;
        drawWaveform(
          waveformCtx,
          data.waveform.data,
          data.waveform.time,
          waveformDuration
        );
      }

      if (fftCtx && data.fft && !isPlaying) {
        drawFFT(fftCtx, data.fft.frequencies, data.fft.magnitude_db);

        if (originalMode && originalData?.fft) {
          drawFFT(
            fftCtx,
            originalData.fft.frequencies,
            originalData.fft.magnitude_db,
            true,
            "#ffd700"
          );
        }

        if (!currentAudioData) currentAudioData = {};
        currentAudioData.fft = data.fft;

        updateFFTLabels(data.fft.frequencies);
      }

      if (spectrogramCtx && data.spectrogram) {
        spectrogramData = data.spectrogram;
        drawSpectrogram(
          spectrogramCtx,
          data.spectrogram.data,
          data.spectrogram.frequencies,
          data.spectrogram.times,
          null
        );

        updateSpectrogramLabels(data.spectrogram.times);
      }

      scheduleEQResponse();
      lastProcessedUrl = null;
    }
  } catch (error) {
    console.error("Process error:", error);
  } finally {
    setLoading(false);
  }
}

function updateEQGain(bandIndex, value) {
  const gainDb = (value / 100) * 24 - 12;
  eqGains[bandIndex] = gainDb;

  if (originalMode) {
    setOriginalToggle(false);
    eqChangedDuringOriginal = true;
    originalMode = false;
  }

  scheduleEQResponse();

  const wasPlaying = isPlaying && audioElement;
  let savedPosition = 0;
  if (wasPlaying) {
    savedPosition = audioElement.currentTime || 0;
    audioElement.pause();
    isPlaying = false;
    togglePlayPauseIcon();
    if (seekbarUpdateInterval) {
      clearInterval(seekbarUpdateInterval);
      seekbarUpdateInterval = null;
    }
    if (fftUpdateInterval) {
      clearInterval(fftUpdateInterval);
      fftUpdateInterval = null;
    }
  }

  clearTimeout(window.eqTimeout);
  window.eqTimeout = setTimeout(async () => {
    await processEQ();

    if (wasPlaying) {
      const newAudio = await loadAudioWithEQ();
      if (newAudio) {
        newAudio.currentTime = savedPosition;
        try {
          if (audioContext && audioContext.state === "suspended") {
            await audioContext.resume();
          }

          setupWebAudioAPI(newAudio);

          await newAudio.play();
          isPlaying = true;
          togglePlayPauseIcon();

          if (seekbarUpdateInterval) {
            clearInterval(seekbarUpdateInterval);
          }
          seekbarUpdateInterval = setInterval(() => {
            if (newAudio && newAudio.duration && !isDragging) {
              currentPosition = newAudio.currentTime / newAudio.duration;
              updateSeekbar(currentPosition);
            }
          }, 100);

          if (fftUpdateInterval) {
            clearInterval(fftUpdateInterval);
          }
          fftUpdateInterval = setInterval(() => {
            updateRealTimeVisualization();
          }, 50);
        } catch (error) {
          if (error.name !== "AbortError") {
            console.error("Error playing audio:", error);
          }
        }
      }
    }
  }, 300);
}

function updateEQHandlePosition(bar, fill, handle) {
  const fillHeight = parseFloat(fill.style.height) || 0;
  const barHeight = bar.offsetHeight;
  const handleTop = barHeight * (1 - fillHeight / 100) - 2;
  handle.style.top = `${Math.max(-2, Math.min(barHeight - 2, handleTop))}px`;
}

function updateEQBarsUI() {
  const eqBars = document.querySelectorAll(".eq-bar");
  eqBars.forEach((bar, index) => {
    if (index < eqGains.length) {
      const fill = bar.querySelector(".fill");
      const handle = bar.querySelector(".eq-handle");
      if (fill) {
        const gainDb = eqGains[index];
        const percent = ((gainDb + 12) / 24) * 100;
        const height = Math.max(0, Math.min(100, percent));
        fill.style.height = height + "%";

        if (handle) {
          updateEQHandlePosition(bar, fill, handle);
        }
      }
    }
  });
}

function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function updateTimelineLabels(duration) {
  const timelineLabels = document.querySelectorAll(".timeline-labels span");
  if (timelineLabels.length >= 6 && duration > 0) {
    const intervals = [0, 0.25, 0.5, 0.75, 1.0];
    timelineLabels.forEach((label, index) => {
      if (index < intervals.length) {
        const time = intervals[index] * duration;
        label.textContent = formatTime(time);
      } else if (index === intervals.length) {
        label.textContent = formatTime(duration);
      }
    });
  }
}

function updateSeekbar(position) {
  const seekbar = document.querySelector(".seekbar");
  if (!seekbar) return;

  const track = seekbar.querySelector(".track");
  const thumb = seekbar.querySelector(".thumb");
  const positionPercent = Math.max(0, Math.min(100, position * 100));

  if (track) {
    track.style.width = `${positionPercent}%`;
  }
  if (thumb) {
    thumb.style.left = `${positionPercent}%`;
  }

  const duration = currentAudioData?.duration || 0;
  const currentTime = position * duration;
  const timeLabels = document.querySelectorAll(".time-label");

  if (timeLabels[0]) {
    timeLabels[0].textContent = formatTime(currentTime);
  }
  if (timeLabels[1]) {
    timeLabels[1].textContent = formatTime(duration);
  }
}

function setupSeekbar() {
  const seekbar = document.querySelector(".seekbar");
  if (!seekbar) return;

  const handleSeek = (e, updateAudio = false) => {
    const rect = seekbar.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const position = Math.max(0, Math.min(1, x / rect.width));
    currentPosition = position;
    updateSeekbar(position);

    if (waveformCtx && currentAudioData) {
      const duration = currentAudioData.duration;
      drawWaveform(
        waveformCtx,
        currentAudioData.waveform.data,
        currentAudioData.waveform.time,
        duration
      );

      const ctx = waveformCtx;
      const { width, height } = ctx.canvas;
      const xPos = position * width;
      ctx.strokeStyle = "#ff4a88";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xPos, 0);
      ctx.lineTo(xPos, height);
      ctx.stroke();
    }

    if (
      updateAudio &&
      audioElement &&
      audioElement.duration &&
      currentAudioData
    ) {
      audioElement.currentTime = position * audioElement.duration;
    }
  };

  seekbar.addEventListener("click", (e) => handleSeek(e, true));

  seekbar.addEventListener("mousedown", (e) => {
    isDragging = true;
    handleSeek(e, false);
  });

  document.addEventListener("mousemove", (e) => {
    if (isDragging) {
      handleSeek(e, false);
    }
  });

  document.addEventListener("mouseup", () => {
    if (isDragging) {
      isDragging = false;

      if (audioElement && audioElement.duration && currentAudioData) {
        audioElement.currentTime = currentPosition * audioElement.duration;
      }
    }
  });

  seekbar.addEventListener("touchstart", (e) => {
    e.preventDefault();
    isDragging = true;
    const touch = e.touches[0];
    const rect = seekbar.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const position = Math.max(0, Math.min(1, x / rect.width));
    currentPosition = position;
    updateSeekbar(position);
  });

  document.addEventListener("touchmove", (e) => {
    if (isDragging) {
      e.preventDefault();
      const touch = e.touches[0];
      const rect = seekbar.getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const position = Math.max(0, Math.min(1, x / rect.width));
      currentPosition = position;
      updateSeekbar(position);
    }
  });

  document.addEventListener("touchend", () => {
    if (isDragging) {
      isDragging = false;

      if (audioElement && audioElement.duration && currentAudioData) {
        audioElement.currentTime = currentPosition * audioElement.duration;
      }
    }
  });
}

window.addEventListener("DOMContentLoaded", () => {
  waveformCtx = initCanvas("waveform");
  fftCtx = initCanvas("fft");
  spectrogramCtx = initCanvas("spectrogram");
  eqCurveCtx = initCanvas("eq-curve");

  setModeLabel("None");
  setOriginalToggle(false);

  updateEQCurveLabels();

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "audio/*";
  fileInput.style.display = "none";
  fileInput.addEventListener("change", (e) => {
    if (e.target.files[0]) {
      uploadAudio(e.target.files[0]);
    }
  });
  document.body.appendChild(fileInput);

  const openFileBtn = document.querySelector(".top-left .btn");
  if (openFileBtn) {
    openFileBtn.addEventListener("click", () => {
      fileInput.click();
    });
  }

  const topButtons = document.querySelectorAll(".top-left .btn");
  const addToListBtn = topButtons.length > 1 ? topButtons[1] : null;
  if (addToListBtn) {
    addToListBtn.addEventListener("click", () => {
      addCurrentTrackToPlaylist();
    });
  }

  const originalToggle = document.getElementById("originalToggle");
  if (originalToggle) {
    originalToggle.addEventListener("change", async (e) => {
      await toggleOriginalMode(e.target.checked);
    });
  }

  scheduleEQResponse();

  playlist = loadPlaylistFromStorage();
  renderPlaylistUI();

  const eqBars = document.querySelectorAll(".eq-bar");
  eqBars.forEach((bar, index) => {
    const fill = bar.querySelector(".fill");
    if (fill) {
      let handle = bar.querySelector(".eq-handle");
      if (!handle) {
        handle = document.createElement("div");
        handle.className = "eq-handle";
        handle.style.cssText = `
          position: absolute;
          left: -2px;
          right: -2px;
          width: calc(100% + 4px);
          height: 4px;
          background: #4fb4ff;
          border-radius: 2px;
          cursor: ns-resize;
          z-index: 10;
          pointer-events: auto;
          transition: background 0.15s ease;
        `;
        bar.appendChild(handle);

        handle.addEventListener("mouseenter", () => {
          if (!isDraggingEQ) {
            handle.style.background = "#7f5cff";
          }
        });
        handle.addEventListener("mouseleave", () => {
          if (!isDraggingEQ) {
            handle.style.background = "#4fb4ff";
          }
        });
      }

      updateEQHandlePosition(bar, fill, handle);

      const updateEQFromY = (clientY) => {
        const rect = bar.getBoundingClientRect();
        const percent = 1 - (clientY - rect.top) / rect.height;
        const height = Math.max(0, Math.min(100, percent * 100));
        fill.style.height = height + "%";
        updateEQHandlePosition(bar, fill, handle);
        updateEQGain(index, height);
      };

      const handleMouseDown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        isDraggingEQ = true;
        draggingEQIndex = index;
        bar.style.cursor = "ns-resize";
        handle.style.background = "#7f5cff";
        updateEQFromY(e.clientY);
      };

      handle.addEventListener("mousedown", handleMouseDown);
      bar.addEventListener("mousedown", (e) => {
        if (e.target === bar || e.target === fill) {
          handleMouseDown(e);
        }
      });

      const handleTouchStart = (e) => {
        e.preventDefault();
        e.stopPropagation();
        isDraggingEQ = true;
        draggingEQIndex = index;
        const touch = e.touches[0];
        updateEQFromY(touch.clientY);
      };

      handle.addEventListener("touchstart", handleTouchStart);
      bar.addEventListener("touchstart", (e) => {
        if (e.target === bar || e.target === fill) {
          handleTouchStart(e);
        }
      });
    }
  });

  document.addEventListener("mousemove", (e) => {
    if (isDraggingEQ && draggingEQIndex >= 0) {
      const bar = eqBars[draggingEQIndex];
      const fill = bar.querySelector(".fill");
      const handle = bar.querySelector(".eq-handle");
      if (fill && handle) {
        const rect = bar.getBoundingClientRect();
        const percent = 1 - (e.clientY - rect.top) / rect.height;
        const height = Math.max(0, Math.min(100, percent * 100));
        fill.style.height = height + "%";
        updateEQHandlePosition(bar, fill, handle);
        updateEQGain(draggingEQIndex, height);
      }
    }
  });

  document.addEventListener("mouseup", () => {
    if (isDraggingEQ) {
      isDraggingEQ = false;
      if (draggingEQIndex >= 0) {
        const bar = eqBars[draggingEQIndex];
        const handle = bar.querySelector(".eq-handle");
        bar.style.cursor = "";
        if (handle) {
          handle.style.background = "#4fb4ff";
        }
        draggingEQIndex = -1;
      }
    }
  });

  document.addEventListener("touchmove", (e) => {
    if (isDraggingEQ && draggingEQIndex >= 0 && e.touches.length > 0) {
      e.preventDefault();
      const bar = eqBars[draggingEQIndex];
      const fill = bar.querySelector(".fill");
      const handle = bar.querySelector(".eq-handle");
      if (fill && handle) {
        const touch = e.touches[0];
        const rect = bar.getBoundingClientRect();
        const percent = 1 - (touch.clientY - rect.top) / rect.height;
        const height = Math.max(0, Math.min(100, percent * 100));
        fill.style.height = height + "%";
        updateEQHandlePosition(bar, fill, handle);
        updateEQGain(draggingEQIndex, height);
      }
    }
  });

  document.addEventListener("touchend", () => {
    if (isDraggingEQ) {
      isDraggingEQ = false;
      if (draggingEQIndex >= 0) {
        const bar = eqBars[draggingEQIndex];
        const handle = bar.querySelector(".eq-handle");
        if (handle) {
          handle.style.background = "#4fb4ff";
        }
        draggingEQIndex = -1;
      }
    }
  });

  scheduleEQResponse();

  updateEQBarsUI();

  setupAutoEQ();

  setupSeekbar();

  setupPlayPauseButton();

  setupStopButton();

  if (!currentAudioData) {
    if (waveformCtx) {
      drawWaveform(waveformCtx, [], [], 1);
    }
    if (fftCtx) {
      drawFFT(fftCtx, [], []);
    }

    updateSeekbar(0);
  }
});

function updateAutoEQUI(enabled) {
  const fftCheckbox = document.querySelector(
    ".fft-panel .switch input[type='checkbox']"
  );
  if (fftCheckbox) {
    fftCheckbox.checked = enabled;
  }

  const autoeqValue = document.querySelector(".autoeq-panel .panel-row .value");
  if (autoeqValue) {
    autoeqValue.textContent = enabled ? "ON" : "OFF";
  }
}

function setupAutoEQ() {
  const fftCheckbox = document.querySelector(
    ".fft-panel .switch input[type='checkbox']"
  );

  if (fftCheckbox) {
    fftCheckbox.checked = autoEQEnabled;
    updateAutoEQUI(autoEQEnabled);

    fftCheckbox.addEventListener("change", async (e) => {
      autoEQEnabled = e.target.checked;
      updateAutoEQUI(autoEQEnabled);

      if (autoEQEnabled && currentAudioData) {
        setLoading(true, "Suggesting EQ...");
        const newGains = await suggestEQFromModel();
        setLoading(false);

        eqGains = [...newGains];
        updateEQBarsUI();
        scheduleEQResponse();

        if (originalMode) {
          setOriginalToggle(false);
          originalMode = false;
        }

        const wasPlaying = isPlaying && audioElement;
        let savedPosition = 0;
        if (wasPlaying) {
          savedPosition = audioElement.currentTime || 0;
          audioElement.pause();
          isPlaying = false;
          togglePlayPauseIcon();
          if (seekbarUpdateInterval) {
            clearInterval(seekbarUpdateInterval);
            seekbarUpdateInterval = null;
          }
          if (fftUpdateInterval) {
            clearInterval(fftUpdateInterval);
            fftUpdateInterval = null;
          }
        }

        clearTimeout(window.eqTimeout);
        window.eqTimeout = setTimeout(async () => {
          await processEQ();
          if (wasPlaying) {
            const newAudio = await loadAudioWithEQ();
            if (newAudio) {
              newAudio.currentTime = savedPosition;
              try {
                if (audioContext && audioContext.state === "suspended") {
                  await audioContext.resume();
                }
                setupWebAudioAPI(newAudio);
                await newAudio.play();
                isPlaying = true;
                togglePlayPauseIcon();

                if (seekbarUpdateInterval) clearInterval(seekbarUpdateInterval);
                seekbarUpdateInterval = setInterval(() => {
                  if (newAudio && newAudio.duration && !isDragging) {
                    currentPosition = newAudio.currentTime / newAudio.duration;
                    updateSeekbar(currentPosition);
                  }
                }, 100);

                if (fftUpdateInterval) clearInterval(fftUpdateInterval);
                fftUpdateInterval = setInterval(() => {
                  updateRealTimeVisualization();
                }, 50);
              } catch (error) {
                if (error.name !== "AbortError") {
                  console.error("Error playing audio:", error);
                }
              }
            }
          }
        }, 200);
      } else {
        console.log("Auto-EQ disabled");
      }
    });
  }

  const autoeqRow = document.querySelector(".autoeq-panel .panel-row");
  if (autoeqRow) {
    autoeqRow.style.cursor = "pointer";
    autoeqRow.addEventListener("click", () => {
      autoEQEnabled = !autoEQEnabled;
      updateAutoEQUI(autoEQEnabled);

      if (fftCheckbox) {
        fftCheckbox.checked = autoEQEnabled;
        fftCheckbox.dispatchEvent(new Event("change"));
      }
    });
  }
}

function togglePlayPauseIcon() {
  const playIcon = document.querySelector(".play-icon");
  const pauseIcon = document.querySelector(".pause-icon");

  if (isPlaying) {
    if (playIcon) playIcon.style.display = "none";
    if (pauseIcon) pauseIcon.style.display = "block";
  } else {
    if (playIcon) playIcon.style.display = "block";
    if (pauseIcon) pauseIcon.style.display = "none";
  }
}

function setupWebAudioAPI(audioElement) {
  try {
    if (!audioElement) {
      return false;
    }

    if (audioSource && audioElement._audioSourceConnected) {
      return true;
    }

    if (!audioContext) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }

    if (audioContext.state === "suspended") {
      audioContext.resume();
    }

    if (!analyserNode) {
      analyserNode = audioContext.createAnalyser();
      analyserNode.fftSize = 2048;
      analyserNode.smoothingTimeConstant = 0.8;
    }

    if (!audioSource) {
      try {
        audioSource = audioContext.createMediaElementSource(audioElement);
        audioSource.connect(analyserNode);
        analyserNode.connect(audioContext.destination);

        audioElement._audioSourceConnected = true;
      } catch (error) {
        if (error.name === "InvalidStateError") {
          audioElement._audioSourceConnected = true;
          return false;
        }
        throw error;
      }
    }

    return true;
  } catch (error) {
    console.error("Error setting up Web Audio API:", error);
    return false;
  }
}

async function loadAudioWithEQ() {
  if (!currentFilename) return null;

  setLoading(true, "Loading audio...");
  try {
    const res = await fetch("/api/audio/play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: currentFilename,
        eq_gains: eqGains,
      }),
    });

    const data = await res.json();
    if (!data.success) {
      console.error("Error loading audio:", data.error);
      return null;
    }

    if (!audioElement) {
      audioElement = new Audio();

      audioElement.addEventListener(
        "loadedmetadata",
        () => {
          console.log("Audio loaded, duration:", audioElement.duration);
          const duration = audioElement.duration || 0;
          if (duration) {
            if (!currentAudioData) currentAudioData = {};
            currentAudioData.duration = duration;
            updateTimelineLabels(duration);
          }

          if (
            !audioSource &&
            !audioElement._audioSourceConnected &&
            audioElement.src
          ) {
            setupWebAudioAPI(audioElement);
          }
        },
        { once: false }
      );

      audioElement.addEventListener("timeupdate", () => {
        if (!isDragging && audioElement.duration) {
          currentPosition = audioElement.currentTime / audioElement.duration;
          updateSeekbar(currentPosition);
        }
      });

      audioElement.addEventListener("ended", () => {
        isPlaying = false;
        currentPosition = 0;
        updateSeekbar(0);
        togglePlayPauseIcon();
        if (seekbarUpdateInterval) {
          clearInterval(seekbarUpdateInterval);
          seekbarUpdateInterval = null;
        }
        if (fftUpdateInterval) {
          clearInterval(fftUpdateInterval);
          fftUpdateInterval = null;
        }

        if (fftCtx && currentAudioData && currentAudioData.fft) {
          drawFFT(
            fftCtx,
            currentAudioData.fft.frequencies,
            currentAudioData.fft.magnitude_db
          );
        }
        if (spectrogramCtx && spectrogramData) {
          drawSpectrogram(
            spectrogramCtx,
            spectrogramData.data,
            spectrogramData.frequencies,
            spectrogramData.times,
            null
          );
        }
      });

      audioElement.addEventListener("error", (e) => {
        console.error("Audio error:", e);
        alert("Lỗi khi phát audio. Vui lòng thử lại.");
        isPlaying = false;
        togglePlayPauseIcon();
      });
    }

    const newUrl = data.audio_url;

    let currentSrc = "";
    let newUrlPath = "";
    try {
      if (audioElement.src) {
        currentSrc = new URL(audioElement.src, window.location.origin).pathname;
      }
      if (newUrl) {
        newUrlPath = new URL(newUrl, window.location.origin).pathname;
      }
    } catch (e) {
      currentSrc = audioElement.src || "";
      newUrlPath = newUrl || "";
    }
    if (currentSrc !== newUrlPath || !audioElement.src) {
      if (isPlaying) {
        audioElement.pause();
        isPlaying = false;
      }

      if (audioSource) {
        try {
          audioSource.disconnect();
        } catch (e) {}
        audioSource = null;

        if (audioElement._audioSourceConnected) {
          delete audioElement._audioSourceConnected;
        }
      }
      audioElement.src = newUrl;
      audioElement.load();

      await new Promise((resolve, reject) => {
        const onLoadedMetadata = () => {
          audioElement.removeEventListener("loadedmetadata", onLoadedMetadata);
          audioElement.removeEventListener("error", onError);
          resolve();
        };
        const onError = (e) => {
          audioElement.removeEventListener("loadedmetadata", onLoadedMetadata);
          audioElement.removeEventListener("error", onError);
          reject(e);
        };
        if (audioElement.readyState >= 1) {
          onLoadedMetadata();
        } else {
          audioElement.addEventListener("loadedmetadata", onLoadedMetadata, {
            once: true,
          });
          audioElement.addEventListener("error", onError, { once: true });
        }
      });
    } else {
      if (
        !audioSource &&
        !audioElement._audioSourceConnected &&
        audioElement.readyState >= 1
      ) {
        setupWebAudioAPI(audioElement);
      }
    }

    lastProcessedUrl = data.audio_url;
    audioElement._mode = "eq";
    return audioElement;
  } catch (error) {
    console.error("Error loading audio:", error);
    return null;
  } finally {
    setLoading(false);
  }
}

async function loadAudioOriginal() {
  if (!currentFilename) return null;

  setLoading(true, "Loading original...");
  try {
    const res = await fetch("/api/audio/play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: currentFilename,
        original: true,
      }),
    });

    const data = await res.json();
    if (!data.success) {
      console.error("Error loading original audio:", data.error);
      return null;
    }

    if (!audioElement) {
      audioElement = new Audio();

      audioElement.addEventListener("loadedmetadata", () => {
        const duration = audioElement.duration || 0;
        if (duration) {
          if (!currentAudioData) currentAudioData = {};
          currentAudioData.duration = duration;
          updateTimelineLabels(duration);
        }
        if (
          !audioSource &&
          !audioElement._audioSourceConnected &&
          audioElement.src
        ) {
          setupWebAudioAPI(audioElement);
        }
      });

      audioElement.addEventListener("timeupdate", () => {
        if (!isDragging && audioElement.duration) {
          currentPosition = audioElement.currentTime / audioElement.duration;
          updateSeekbar(currentPosition);
        }
      });
    }

    const newUrl = data.audio_url;
    if (audioElement.src !== newUrl) {
      if (isPlaying) {
        audioElement.pause();
        isPlaying = false;
      }
      if (audioSource) {
        try {
          audioSource.disconnect();
        } catch (e) {}
        audioSource = null;
        if (audioElement._audioSourceConnected) {
          delete audioElement._audioSourceConnected;
        }
      }
      audioElement.src = newUrl;
      audioElement.load();
    }

    audioElement._mode = "original";
    return audioElement;
  } catch (error) {
    console.error("Error loading original audio:", error);
    return null;
  } finally {
    setLoading(false);
  }
}

function updateRealTimeVisualization() {
  if (!isPlaying || !audioElement) return;

  if (fftCtx && analyserNode) {
    drawFFTRealTime(fftCtx, analyserNode);
  }

  if (spectrogramCtx && spectrogramData && audioElement.duration) {
    const currentTime = audioElement.currentTime;
    drawSpectrogram(
      spectrogramCtx,
      spectrogramData.data,
      spectrogramData.frequencies,
      spectrogramData.times,
      currentTime
    );
  }
}

async function setupPlayPauseButton() {
  const playPauseBtn = document.getElementById("playPauseBtn");
  if (!playPauseBtn) return;

  playPauseBtn.addEventListener("click", async () => {
    if (!currentAudioData) {
      alert("Vui lòng upload file audio trước!");
      return;
    }

    if (!isPlaying) {
      let audio = audioElement;

      const needOriginal = originalMode;
      const needMode = needOriginal ? "original" : "eq";

      if (!audio || !audio.src || audio._mode !== needMode) {
        audio = needOriginal
          ? await loadAudioOriginal()
          : await loadAudioWithEQ();
        if (!audio) {
          alert("Không thể tải audio. Vui lòng thử lại.");
          return;
        }
      }

      if (currentAudioData.duration) {
        audio.currentTime = currentPosition * currentAudioData.duration;
      }

      if (
        !audioSource &&
        !audio._audioSourceConnected &&
        audio.readyState >= 1
      ) {
        setupWebAudioAPI(audio);
      }

      try {
        if (audioContext && audioContext.state === "suspended") {
          await audioContext.resume();
        }

        try {
          await audio.play();
          isPlaying = true;
          togglePlayPauseIcon();
        } catch (error) {
          if (error.name !== "AbortError") {
            console.error("Error playing audio:", error);
            alert("Không thể phát audio. Vui lòng thử lại.");
            isPlaying = false;
            togglePlayPauseIcon();
          }
        }

        if (!seekbarUpdateInterval) {
          seekbarUpdateInterval = setInterval(() => {
            if (audio && audio.duration && !isDragging) {
              currentPosition = audio.currentTime / audio.duration;
              updateSeekbar(currentPosition);
            }
          }, 100);
        }

        if (!fftUpdateInterval) {
          fftUpdateInterval = setInterval(() => {
            updateRealTimeVisualization();
          }, 50);
        }
      } catch (error) {
        console.error("Play error:", error);
        alert("Không thể phát audio. Vui lòng thử lại.");
        isPlaying = false;
        togglePlayPauseIcon();
      }
    } else {
      if (audioElement) {
        audioElement.pause();
      }
      isPlaying = false;
      togglePlayPauseIcon();

      if (seekbarUpdateInterval) {
        clearInterval(seekbarUpdateInterval);
        seekbarUpdateInterval = null;
      }

      if (fftUpdateInterval) {
        clearInterval(fftUpdateInterval);
        fftUpdateInterval = null;
      }

      if (fftCtx && currentAudioData && currentAudioData.fft) {
        drawFFT(
          fftCtx,
          currentAudioData.fft.frequencies,
          currentAudioData.fft.magnitude_db
        );
      }
      if (spectrogramCtx && spectrogramData) {
        drawSpectrogram(
          spectrogramCtx,
          spectrogramData.data,
          spectrogramData.frequencies,
          spectrogramData.times,
          null
        );
      }
    }
  });
}

function setupStopButton() {
  const stopBtn = document.getElementById("stopBtn");
  if (!stopBtn) return;

  stopBtn.addEventListener("click", () => {
    if (!currentAudioData) return;

    if (audioElement) {
      audioElement.pause();
      audioElement.currentTime = 0;
    }

    isPlaying = false;
    currentPosition = 0;
    updateSeekbar(0);
    togglePlayPauseIcon();

    if (seekbarUpdateInterval) {
      clearInterval(seekbarUpdateInterval);
      seekbarUpdateInterval = null;
    }

    if (fftUpdateInterval) {
      clearInterval(fftUpdateInterval);
      fftUpdateInterval = null;
    }

    if (fftCtx && currentAudioData && currentAudioData.fft) {
      drawFFT(
        fftCtx,
        currentAudioData.fft.frequencies,
        currentAudioData.fft.magnitude_db
      );
    }
    if (spectrogramCtx && spectrogramData) {
      drawSpectrogram(
        spectrogramCtx,
        spectrogramData.data,
        spectrogramData.frequencies,
        spectrogramData.times,
        null
      );
    }
  });
}
