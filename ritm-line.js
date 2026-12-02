"use strict";

(() => {

    const $ = id => document.getElementById(id);

    const filesInput = $("files");
    const library = $("library");
    const timeline = $("timeline");
    const track = $("track");
    const ruler = $("ruler");
    const playhead = $("playhead");
    const currentName = $("currentName");
    const currentInfo = $("currentInfo");
    const currentTime = $("currentTime");
    const playerProgress = $("playerProgress");
    const clipName = $("clipName");
    const clipStart = $("clipStart");
    const clipEnd = $("clipEnd");
    const fadeIn = $("fadeIn");
    const fadeOut = $("fadeOut");
    const volume = $("volume");
    const fadeInValue = $("fadeInValue");
    const fadeOutValue = $("fadeOutValue");
    const volumeValue = $("volumeValue");
    const speed = $("speed");
    const speedValue = $("speedValue");
    const pitch = $("pitch");
    const pitchValue = $("pitchValue");
    const pan = $("pan");
    const panValue = $("panValue");
    const echo = $("echo");
    const echoValue = $("echoValue");
    const reverb = $("reverb");
    const reverbValue = $("reverbValue");
    const bass = $("bass");
    const bassValue = $("bassValue");
    const treble = $("treble");
    const trebleValue = $("trebleValue");
    const reverse = $("reverse");
    const statusTop = $("status");
    const statusBottom = $("statusBottom");
    const zoomText = $("zoomText");
    const playBtn = $("play");
    const saveRemixBtn = $("saveRemix");
    const exportBtn = $("export");

    const savedRemixesNav = $("savedRemixesNav");
    const studioNav = $("studioNav");
    const savedRemixesSection = $("savedRemixesSection");
    const savedRemixesList = $("savedRemixesList");

    const aiPanel = $("aiPanel");
    const aiBadge = $("aiBadge");
    const aiLog = $("aiLog");
    const aiForm = $("aiForm");
    const aiInput = $("aiInput");
    const aiSend = $("aiSend");
    const aiCancel = $("aiCancel");
    const aiChips = $("aiChips");

    const BASE_PPS = 70;
    const PEAKS_PER_SEC = 100;
    const MAX_HISTORY = 100;
    const MIN_CLIP = 0.1;

    let songs = [];
    let clips = [];

    let selectedSong = null;
    let selectedClip = null;

    let zoom = 100;
    let pixelsPerSecond = BASE_PPS;

    let decodeCtx = null;
    let audioContext = null;
    let playingSources = [];
    let playToken = 0;
    let rafId = 0;

    let undoStack = [];
    let undoIndex = -1;


    /* ---------- ابزارهای کمکی ---------- */

    function clamp(value, min, max) {
        return Math.min(Math.max(value, min), max);
    }

    function uid() {
        if (window.crypto && crypto.randomUUID) {
            return crypto.randomUUID();
        }
        return Date.now().toString(36) + Math.random().toString(36).slice(2);
    }

    function toFa(value) {
        return String(value)
            .replace(/\d/g, d => "۰۱۲۳۴۵۶۷۸۹"[d])
            .replace(".", "٫");
    }

    function formatTime(seconds) {
        seconds = Math.max(0, Number(seconds) || 0);
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return String(minutes).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
    }

    function setStatus(text) {
        statusTop.textContent = text;
        statusBottom.textContent = text;
    }

    function getPlaybackRate(clip) {
        const speedValue = clamp(Number(clip.speed) || 1, 0.25, 2);
        const pitchValue = clamp(Number(clip.pitch) || 0, -12, 12);
        return speedValue * Math.pow(2, pitchValue / 12);
    }

    function clipDuration(clip) {
        const sourceDuration = Math.max(0, clip.end - clip.start);
        return sourceDuration / getPlaybackRate(clip);
    }

    function totalDuration() {
        return clips.reduce(
            (max, c) => Math.max(max, c.timeline + clipDuration(c)),
            0
        );
    }

    function round2(n) {
        return Math.round(n * 100) / 100;
    }


    /* ---------- دیکد صدا و ساخت شکل موج ---------- */

    function getDecodeCtx() {
        if (!decodeCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            decodeCtx = new Ctx();
        }
        return decodeCtx;
    }

    function decodeArrayBuffer(arrayBuffer) {
        const ctx = getDecodeCtx();
        return new Promise((resolve, reject) => {
            const result = ctx.decodeAudioData(arrayBuffer, resolve, reject);
            if (result && result.catch) {
                result.catch(reject);
            }
        });
    }

    function computePeaks(buffer) {
        const n = Math.max(1, Math.ceil(buffer.duration * PEAKS_PER_SEC));
        const peaks = new Float32Array(n);
        const per = buffer.length / n;

        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
            const data = buffer.getChannelData(ch);

            for (let i = 0; i < n; i++) {
                const from = Math.floor(i * per);
                const to = Math.min(buffer.length, Math.floor((i + 1) * per));
                let max = peaks[i];

                for (let j = from; j < to; j++) {
                    const v = Math.abs(data[j]);
                    if (v > max) {
                        max = v;
                    }
                }

                peaks[i] = max;
            }
        }

        return peaks;
    }

    /* ---------- تحلیل صدا: BPM، گام و انرژی ---------- */

    // این تحلیل‌ها «تقریبی» هستند و برای کمک به دستیار هوش مصنوعی و نمایش در کتابخانه استفاده می‌شوند.

    const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
    const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
    const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
    const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
    const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

    const nextTick = () => new Promise(resolve => setTimeout(resolve, 0));

    function num(value, fallback) {
        const n = Number(value);
        return Number.isFinite(n) ? n : fallback;
    }

    function mixToMono(buffer) {

        const length = buffer.length;
        const channels = buffer.numberOfChannels;
        const mono = new Float32Array(length);

        for (let c = 0; c < channels; c++) {
            const data = buffer.getChannelData(c);
            for (let i = 0; i < length; i++) {
                mono[i] += data[i];
            }
        }

        if (channels > 1) {
            for (let i = 0; i < length; i++) {
                mono[i] /= channels;
            }
        }

        return mono;
    }

    function detectTempo(mono, sampleRate) {

        const FPS = 200;
        const hop = Math.max(1, Math.floor(sampleRate / FPS));
        const fps = sampleRate / hop;
        const limit = Math.min(mono.length, Math.floor(sampleRate * 150));
        const frames = Math.floor(limit / hop);

        if (frames < fps * 8) {
            return null;
        }

        // دو باند: باس (کیک) و تیزی‌ها (اسنیر و هت). آهنگ‌های بی‌کیک هم ضرب دارند.
        const alpha = 1 - Math.exp(-2 * Math.PI * 120 / sampleRate);
        const eLow = new Float32Array(frames);
        const eHigh = new Float32Array(frames);

        let y1 = 0;
        let y2 = 0;
        let prev = 0;

        for (let f = 0; f < frames; f++) {

            let sumLow = 0;
            let sumHigh = 0;
            const base = f * hop;

            for (let j = 0; j < hop; j++) {

                const x = mono[base + j];

                y1 += alpha * (x - y1);
                y2 += alpha * (y1 - y2);
                sumLow += y2 * y2;

                const d = x - prev;
                prev = x;
                sumHigh += d * d;
            }

            eLow[f] = sumLow / hop;
            eHigh[f] = sumHigh / hop;
        }

        const onset = new Float32Array(frames);

        [eLow, eHigh].forEach(energy => {

            let mean = 0;

            for (let f = 0; f < frames; f++) {
                mean += energy[f];
            }

            mean = mean / frames + 1e-12;

            // لگاریتم نسبت به میانگین (مستقل از بلندی صدا) و هموارسازی ۳ فریمی
            const logEnv = new Float32Array(frames);

            for (let f = 0; f < frames; f++) {
                logEnv[f] = Math.log(1 + energy[f] / mean);
            }

            const smooth = new Float32Array(frames);

            for (let f = 1; f < frames - 1; f++) {
                smooth[f] = (logEnv[f - 1] + logEnv[f] + logEnv[f + 1]) / 3;
            }

            const flux = new Float32Array(frames);

            for (let f = 1; f < frames; f++) {
                const d = smooth[f] - smooth[f - 1];
                flux[f] = d > 0 ? d : 0;
            }

            // آستانه‌ی تطبیقی: کم کردن میانگین محلی (±۰٫۲ ثانیه)
            const prefix = new Float64Array(frames + 1);

            for (let f = 0; f < frames; f++) {
                prefix[f + 1] = prefix[f] + flux[f];
            }

            const half = Math.round(fps * 0.2);
            let positiveSum = 0;
            const cleaned = new Float32Array(frames);

            for (let f = 0; f < frames; f++) {

                const lo = Math.max(0, f - half);
                const hi = Math.min(frames, f + half + 1);
                const local = (prefix[hi] - prefix[lo]) / (hi - lo);

                cleaned[f] = Math.max(0, flux[f] - local * 1.5);
                positiveSum += cleaned[f];
            }

            const scale = positiveSum / frames + 1e-9;

            for (let f = 0; f < frames; f++) {
                onset[f] += cleaned[f] / scale;
            }
        });

        const lagMin = Math.floor(fps * 60 / 200);
        const lagMax = Math.ceil(fps * 60 / 60);
        const size = lagMax * 2 + 2;
        const r = new Float32Array(size);

        for (let lag = lagMin - 1; lag < size && lag < frames; lag++) {

            let s = 0;

            for (let i = 0; i + lag < frames; i++) {
                s += onset[i] * onset[i + lag];
            }

            r[lag] = s / (frames - lag);
        }

        let best = -1;
        let bestScore = -Infinity;
        let rangeSum = 0;
        let rangeCount = 0;

        for (let lag = lagMin; lag <= lagMax; lag++) {

            const bpm = 60 * fps / lag;
            const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.8, 2));
            const score = (r[lag] + 0.5 * r[lag * 2]) * prior;

            rangeSum += r[lag];
            rangeCount++;

            if (score > bestScore) {
                bestScore = score;
                best = lag;
            }
        }

        if (best < 0 || !(r[best] > 0)) {
            return null;
        }

        const confidence = r[best] / (rangeSum / rangeCount);

        const y1v = r[best - 1];
        const y2v = r[best];
        const y3v = r[best + 1];
        const denom = y1v - 2 * y2v + y3v;

        let offset = 0;

        if (denom < 0) {
            offset = clamp(0.5 * (y1v - y3v) / denom, -1, 1);
        }

        let bpm = 60 * fps / (best + offset);

        while (bpm < 70) {
            bpm *= 2;
        }

        while (bpm >= 180) {
            bpm /= 2;
        }

        // پیدا کردن اولین بیت (فاز شبکه‌ی بیت)
        const period = fps * 60 / bpm;

        let bestPhase = 0;
        let bestSum = -1;

        for (let phase = 0; phase < period; phase += 0.5) {

            let s = 0;

            for (let t = phase; t < frames; t += period) {
                s += onset[Math.round(t)] || 0;
            }

            if (s > bestSum) {
                bestSum = s;
                bestPhase = phase;
            }
        }

        return {
            bpm: Math.round(bpm * 10) / 10,
            firstBeat: Math.round(bestPhase / fps * 1000) / 1000,
            confidence
        };
    }

    function fft(re, im) {

        const n = re.length;

        for (let i = 1, j = 0; i < n; i++) {

            let bit = n >> 1;

            for (; j & bit; bit >>= 1) {
                j ^= bit;
            }

            j ^= bit;

            if (i < j) {
                let t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }

        for (let len = 2; len <= n; len <<= 1) {

            const angle = -2 * Math.PI / len;
            const wlr = Math.cos(angle);
            const wli = Math.sin(angle);
            const half = len >> 1;

            for (let i = 0; i < n; i += len) {

                let wr = 1;
                let wi = 0;

                for (let j = 0; j < half; j++) {

                    const a = i + j;
                    const b = a + half;

                    const vr = re[b] * wr - im[b] * wi;
                    const vi = re[b] * wi + im[b] * wr;

                    re[b] = re[a] - vr;
                    im[b] = im[a] - vi;
                    re[a] += vr;
                    im[a] += vi;

                    const nwr = wr * wlr - wi * wli;
                    wi = wr * wli + wi * wlr;
                    wr = nwr;
                }
            }
        }
    }

    function pearson(a, b) {

        const n = a.length;

        let ma = 0;
        let mb = 0;

        for (let i = 0; i < n; i++) {
            ma += a[i];
            mb += b[i];
        }

        ma /= n;
        mb /= n;

        let cov = 0;
        let da = 0;
        let db = 0;

        for (let i = 0; i < n; i++) {
            cov += (a[i] - ma) * (b[i] - mb);
            da += (a[i] - ma) ** 2;
            db += (b[i] - mb) ** 2;
        }

        return da && db ? cov / Math.sqrt(da * db) : 0;
    }

    function detectKey(mono, sampleRate) {

        const factor = Math.max(1, Math.round(sampleRate / 11025));
        const sr2 = sampleRate / factor;
        const N = 4096;
        const hop = 2048;

        const total = Math.floor(mono.length / factor);
        const want = Math.floor(sr2 * 45);
        const startIdx = total > want ? Math.floor((total - want) * 0.4) : 0;
        const endIdx = Math.min(total, startIdx + want);

        if (endIdx - startIdx < N * 4) {
            return null;
        }

        const ds = new Float32Array(endIdx - startIdx);

        for (let i = 0; i < ds.length; i++) {

            let s = 0;
            const base = (startIdx + i) * factor;

            for (let j = 0; j < factor; j++) {
                s += mono[base + j];
            }

            ds[i] = s / factor;
        }

        const hann = new Float32Array(N);

        for (let i = 0; i < N; i++) {
            hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
        }

        const binPc = new Int8Array(N / 2).fill(-1);

        for (let k = 1; k < N / 2; k++) {

            const f = k * sr2 / N;

            if (f >= 110 && f <= 2000) {
                binPc[k] = (((Math.round(12 * Math.log2(f / 440)) + 9) % 12) + 12) % 12;
            }
        }

        const chroma = new Float64Array(12);
        const re = new Float32Array(N);
        const im = new Float32Array(N);

        for (let pos = 0; pos + N <= ds.length; pos += hop) {

            for (let i = 0; i < N; i++) {
                re[i] = ds[pos + i] * hann[i];
                im[i] = 0;
            }

            fft(re, im);

            for (let k = 1; k < N / 2; k++) {
                if (binPc[k] >= 0) {
                    chroma[binPc[k]] += Math.hypot(re[k], im[k]);
                }
            }
        }

        let bestScore = -Infinity;
        let bestPc = 0;
        let bestMinor = false;

        for (let pc = 0; pc < 12; pc++) {

            const rotated = i => chroma[(i + pc) % 12];

            const major = [];
            const minor = [];

            for (let i = 0; i < 12; i++) {
                major.push(rotated(i));
                minor.push(rotated(i));
            }

            const sMajor = pearson(major, KS_MAJOR);
            const sMinor = pearson(minor, KS_MINOR);

            if (sMajor > bestScore) {
                bestScore = sMajor;
                bestPc = pc;
                bestMinor = false;
            }

            if (sMinor > bestScore) {
                bestScore = sMinor;
                bestPc = pc;
                bestMinor = true;
            }
        }

        if (!(bestScore > 0.3)) {
            return null;
        }

        return {
            keyName: NOTE_NAMES[bestPc] + (bestMinor ? "m" : ""),
            camelot: (bestMinor ? CAMELOT_MINOR[bestPc] : CAMELOT_MAJOR[bestPc]) + (bestMinor ? "A" : "B")
        };
    }

    function computeEnergy(mono, sampleRate) {

        const seconds = Math.max(1, Math.ceil(mono.length / sampleRate));
        const energy = new Float32Array(seconds);

        let max = 0;

        for (let s = 0; s < seconds; s++) {

            const from = Math.floor(s * sampleRate);
            const to = Math.min(mono.length, Math.floor((s + 1) * sampleRate));

            let sum = 0;

            for (let i = from; i < to; i++) {
                sum += mono[i] * mono[i];
            }

            const rms = to > from ? Math.sqrt(sum / (to - from)) : 0;

            energy[s] = rms;

            if (rms > max) {
                max = rms;
            }
        }

        for (let s = 0; s < seconds; s++) {
            energy[s] = max > 0 ? Math.sqrt(energy[s] / max) : 0;
        }

        return energy;
    }

    async function analyzeSong(buffer) {

        const result = {
            bpm: null,
            firstBeat: 0,
            keyName: null,
            camelot: null,
            energy: null
        };

        try {

            const mono = mixToMono(buffer);

            await nextTick();

            const tempo = detectTempo(mono, buffer.sampleRate);

            if (tempo && tempo.confidence >= 1.6) {
                result.bpm = tempo.bpm;
                result.firstBeat = tempo.firstBeat;
            }

            await nextTick();

            const key = detectKey(mono, buffer.sampleRate);

            if (key) {
                result.keyName = key.keyName;
                result.camelot = key.camelot;
            }

            await nextTick();

            result.energy = computeEnergy(mono, buffer.sampleRate);

        } catch (error) {
            console.warn("Audio analysis failed:", error);
        }

        return result;
    }

    async function buildSong({ id, name, filename, url, buffer }) {

        const analysis = await analyzeSong(buffer);

        return {
            id,
            name,
            filename,
            url,
            buffer,
            duration: buffer.duration,
            peaks: computePeaks(buffer),
            ...analysis
        };
    }

    function songMeta(song) {

        const parts = [formatTime(song.duration)];

        if (song.bpm) {
            parts.push(`${toFa(Math.round(song.bpm))} BPM`);
        }

        if (song.keyName) {
            parts.push(`${song.keyName} · ${song.camelot}`);
        }

        return parts.join("  ·  ");
    }


    function drawWaveform(canvas, clip) {
        const ctx = canvas.getContext("2d");
        const w = canvas.width;
        const h = canvas.height;

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = "rgba(255,255,255,0.55)";

        const peaks = clip.song.peaks;
        const barW = 2;
        const step = 3;
        const bars = Math.max(1, Math.floor(w / step));
        const span = clipDuration(clip);

        for (let i = 0; i < bars; i++) {
            const t0 = clip.start + (i / bars) * span;
            const t1 = clip.start + ((i + 1) / bars) * span;
            const a = Math.floor(t0 * PEAKS_PER_SEC);
            const b = Math.max(a + 1, Math.ceil(t1 * PEAKS_PER_SEC));

            let m = 0;
            for (let j = a; j < b && j < peaks.length; j++) {
                if (peaks[j] > m) {
                    m = peaks[j];
                }
            }

            const bh = Math.max(2, m * h);
            ctx.fillRect(i * step, (h - bh) / 2, barW, bh);
        }
    }


    /* ---------- واگرد / انجام دوباره ---------- */

    function serializeClips() {
        return JSON.stringify(
            clips.map(c => ({
                id: c.id,
                songId: c.songId,
                start: c.start,
                end: c.end,
                timeline: c.timeline,
                fadeIn: c.fadeIn,
                fadeOut: c.fadeOut,
                volume: c.volume,
                speed: c.speed,
                pitch: c.pitch,
                pan: c.pan,
                echo: c.echo,
                reverb: c.reverb,
                bass: c.bass,
                treble: c.treble,
                reverse: Boolean(c.reverse),
                track: c.track || 0
            }))
        );
    }

    function saveState() {
        const state = serializeClips();

        if (undoIndex >= 0 && undoStack[undoIndex] === state) {
            return;
        }

        undoStack = undoStack.slice(0, undoIndex + 1);
        undoStack.push(state);

        if (undoStack.length > MAX_HISTORY) {
            undoStack.shift();
        }

        undoIndex = undoStack.length - 1;
    }

    function restoreState(state) {
        const previousId = selectedClip ? selectedClip.id : null;

        clips = JSON.parse(state)
            .map(c => ({
                ...c,
                track: c.track || 0,
                song: songs.find(s => s.id === c.songId)
            }))
            .filter(c => c.song);

        selectedClip = clips.find(c => c.id === previousId) || null;

        renderTimeline();
        updateInspector();
    }

    function undo() {
        if (undoIndex <= 0) {
            setStatus("چیزی برای واگرد وجود ندارد.");
            return;
        }

        undoIndex--;
        restoreState(undoStack[undoIndex]);
        setStatus("واگرد انجام شد.");
    }

    function redo() {
        if (undoIndex >= undoStack.length - 1) {
            setStatus("چیزی برای انجام دوباره وجود ندارد.");
            return;
        }

        undoIndex++;
        restoreState(undoStack[undoIndex]);
        setStatus("انجام دوباره اعمال شد.");
    }


    /* ---------- کتابخانه ---------- */

    const API_BASE = "http://localhost:3000";

    filesInput.addEventListener("change", async event => {

        const files = Array.from(event.target.files);

        if (!files.length) {
            return;
        }

        let added = 0;
        let failed = 0;
        let uploaded = false;

        try {

            setStatus("در حال ارسال آهنگ‌ها به بک‌اند...");

            const formData = new FormData();

            files.forEach(file => {
                formData.append("songs", file);
            });

            const response = await fetch(
                `${API_BASE}/api/songs/upload`,
                {
                    method: "POST",
                    body: formData
                }
            );

            if (!response.ok) {
                throw new Error(`Upload failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success) {
                throw new Error(result.message || "Upload failed");
            }

            uploaded = true;

            // شناسه‌های برگشتی بک‌اند را نگه می‌داریم تا بعداً
            // ریمیکس‌ها بتوانند آهنگ‌های ذخیره‌شده را پیدا کنند.
            event.backendSongs = result.songs || [];

        } catch (error) {

            console.error("Backend upload error:", error);

            setStatus(
                "اتصال به بک‌اند برقرار نشد؛ آهنگ‌ها فقط به‌صورت موقت در مرورگر اضافه می‌شوند."
            );
        }

        const backendSongs = event.backendSongs || [];

        for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {

            const file = files[fileIndex];

            setStatus(`در حال پردازش «${file.name}» ...`);

            try {

                const arrayBuffer = await file.arrayBuffer();
                const buffer = await decodeArrayBuffer(arrayBuffer);

                if (!(buffer.duration > 0)) {
                    throw new Error("empty audio");
                }

                const backendSong = backendSongs[fileIndex];

                setStatus(`در حال تحلیل BPM و گام «${file.name}» ...`);

                songs.push(await buildSong({
                    id: backendSong ? (backendSong.id || backendSong.filename || backendSong.name) : uid(),
                    name: file.name,
                    filename: backendSong ? backendSong.filename : null,
                    url: backendSong ? `${API_BASE}${backendSong.url}` : null,
                    buffer
                }));

                added++;

            } catch (error) {

                console.error(error);
                failed++;
            }
        }

        filesInput.value = "";

        renderLibrary();

        if (!selectedSong && songs.length) {
            selectSong(songs[0]);
        }

        if (failed && added) {

            setStatus(
                uploaded
                    ? `${toFa(added)} آهنگ به بک‌اند ارسال و در ادیتور اضافه شد؛ ${toFa(failed)} فایل قابل خواندن نبود.`
                    : `${toFa(added)} آهنگ در ادیتور اضافه شد؛ ${toFa(failed)} فایل قابل خواندن نبود.`
            );

        } else if (failed) {

            setStatus("فایل انتخاب‌شده قابل خواندن نبود.");

        } else if (added) {

            setStatus(
                uploaded
                    ? "آهنگ‌ها با موفقیت به بک‌اند ارسال و به ادیتور اضافه شدند."
                    : "آهنگ‌ها به ادیتور اضافه شدند."
            );
        }
    });


    function renderLibrary() {

        library.innerHTML = "";

        if (!songs.length) {
            const empty = document.createElement("div");
            empty.className = "empty";
            empty.textContent = "هنوز آهنگی اضافه نشده";
            library.appendChild(empty);
            return;
        }

        songs.forEach(song => {

            const item = document.createElement("div");

            item.className =
                "song" +
                (selectedSong && selectedSong.id === song.id ? " selected" : "");

            item.innerHTML = `
                <div class="song-icon">♫</div>
                <div class="song-info">
                    <strong></strong>
                    <span></span>
                </div>
            `;

            item.querySelector("strong").textContent = song.name;
            item.querySelector("span").textContent = songMeta(song);

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "song-delete";
            delBtn.textContent = "حذف";
            delBtn.addEventListener("click", event => {
                event.stopPropagation();
                deleteSong(song);
            });
            item.appendChild(delBtn);

            item.addEventListener("click", () => selectSong(song));

            library.appendChild(item);
        });
    }

    async function deleteSong(song) {

        const used = clips.filter(c => c.song === song).length;

        const confirmed = window.confirm(
            `آهنگ «${song.name}» از کتابخانه و بک‌اند حذف شود؟` +
            (used ? `\n${toFa(used)} قطعه از این آهنگ هم از خط زمان پاک می‌شود.` : "") +
            "\nریمیکس‌های ذخیره‌شده‌ای که از این آهنگ استفاده کرده‌اند دیگر باز نمی‌شوند."
        );

        if (!confirmed) {
            return;
        }

        if (song.filename) {

            try {

                const response = await fetch(
                    `${API_BASE}/api/songs/${encodeURIComponent(song.filename)}`,
                    { method: "DELETE" }
                );

                if (!response.ok && response.status !== 404) {
                    throw new Error(`Delete song failed: ${response.status}`);
                }

            } catch (error) {

                console.error("Delete song error:", error);
                setStatus("حذف آهنگ از بک‌اند انجام نشد. اتصال سرور را بررسی کن.");
                return;
            }
        }

        if (audioContext) {
            stopPlayback(true);
        }

        songs = songs.filter(s => s !== song);
        clips = clips.filter(c => c.song !== song);

        if (selectedClip && selectedClip.song === song) {
            selectedClip = null;
        }

        if (selectedSong === song) {
            selectedSong = null;
            currentName.textContent = "هیچ آهنگی انتخاب نشده";
            currentInfo.textContent = "یک آهنگ را از کتابخانه انتخاب کن.";
        }

        saveState();
        renderLibrary();
        renderTimeline();
        updateInspector();

        if (!selectedSong && songs.length) {
            selectSong(songs[0]);
        }

        setStatus(`آهنگ «${song.name}» حذف شد.`);
    }

    function selectSong(song) {

        selectedSong = song;

        currentName.textContent = song.name;
        currentInfo.textContent = songMeta(song);

        renderLibrary();

        setStatus("آهنگ انتخاب شد. حالا می‌توانی قسمت موردنظر را به ریمیکس اضافه کنی.");
    }


    /* ---------- افزودن و حذف قطعه ---------- */

    $("add").addEventListener("click", addClip);

    function addClip() {

        if (!selectedSong) {
            setStatus("ابتدا یک آهنگ از کتابخانه انتخاب کن.");
            return;
        }

        const clip = {
            id: uid(),
            songId: selectedSong.id,
            song: selectedSong,
            start: 0,
            end: Math.min(10, selectedSong.duration),
            timeline: totalDuration(),
            fadeIn: 0,
            fadeOut: 0,
            volume: 1,
            speed: 1,
            pitch: 0,
            pan: 0,
            echo: 0,
            reverb: 0,
            bass: 0,
            treble: 0,
            reverse: false,
            track: 0
        };

        clips.push(clip);
        selectedClip = clip;

        saveState();
        renderTimeline();
        updateInspector();

        setStatus("قسمت جدید به ریمیکس اضافه شد.");
    }

    function deleteSelected() {

        if (!selectedClip) {
            setStatus("ابتدا یک قطعه را انتخاب کن.");
            return;
        }

        const id = selectedClip.id;

        clips = clips.filter(c => c.id !== id);
        selectedClip = null;

        saveState();
        renderTimeline();
        updateInspector();

        setStatus("قطعه حذف شد.");
    }

    $("delete").addEventListener("click", deleteSelected);


    /* ---------- خط زمان ---------- */

    function selectClip(clip) {

        selectedClip = clip;

        track.querySelectorAll(".clip").forEach(el => {
            el.classList.toggle("selected", el.dataset.id === clip.id);
        });

        updateInspector();
    }

    function deselectClip() {

        if (!selectedClip) {
            return;
        }

        selectedClip = null;

        track.querySelectorAll(".clip.selected").forEach(el => {
            el.classList.remove("selected");
        });

        updateInspector();
    }

    track.addEventListener("pointerdown", event => {
        if (event.target === track || event.target.classList.contains("track-label")) {
            deselectClip();
        }
    });

    function updateClipElement(element, clip) {

        const width = Math.max(50, clipDuration(clip) * pixelsPerSecond);

        element.style.left = `${clip.timeline * pixelsPerSecond}px`;
        element.style.width = `${width}px`;
        element.style.setProperty("--lane", clip.track || 0);

        element.querySelector(".clip-time").textContent =
            `${formatTime(clip.start)} - ${formatTime(clip.end)}`;

        const canvas = element.querySelector(".wave");

        canvas.width = Math.max(1, Math.min(8000, Math.round(width - 14)));
        canvas.height = 65;

        drawWaveform(canvas, clip);
    }

    function createClipElement(clip) {

        const element = document.createElement("div");

        element.className =
            "clip" +
            (selectedClip && selectedClip.id === clip.id ? " selected" : "");

        element.dataset.id = clip.id;

        element.innerHTML = `
            <div class="clip-title"></div>
            <canvas class="wave"></canvas>
            <div class="clip-time"></div>
            <div class="handle left"></div>
            <div class="handle right"></div>
        `;

        element.querySelector(".clip-title").textContent = clip.song.name;

        updateClipElement(element, clip);

        setupClipDrag(element, clip);
        setupHandle(element.querySelector(".handle.left"), element, clip, "left");
        setupHandle(element.querySelector(".handle.right"), element, clip, "right");

        return element;
    }

    function renderTimeline() {

        track.querySelectorAll(".clip").forEach(el => el.remove());

        const maxTime = Math.max(30, totalDuration());

        track.style.width = `${maxTime * pixelsPerSecond + 100}px`;
        ruler.style.width = track.style.width;

        renderRuler(maxTime);

        clips.forEach(clip => {
            track.appendChild(createClipElement(clip));
        });
    }

    function renderRuler(maxTime) {

        ruler.innerHTML = "";

        const step = pixelsPerSecond < 40 ? 10 : 5;

        for (let t = 0; t <= maxTime; t += step) {

            const mark = document.createElement("div");

            mark.className = "ruler-mark";
            mark.style.left = `${t * pixelsPerSecond}px`;
            mark.textContent = formatTime(t);

            ruler.appendChild(mark);
        }
    }

    function setupClipDrag(element, clip) {

        let dragging = false;
        let moved = false;
        let startX = 0;
        let originalTimeline = 0;

        element.addEventListener("pointerdown", event => {

            if (event.target.classList.contains("handle")) {
                return;
            }

            event.preventDefault();

            selectClip(clip);

            dragging = true;
            moved = false;
            startX = event.clientX;
            originalTimeline = clip.timeline;

            element.setPointerCapture(event.pointerId);
        });

        element.addEventListener("pointermove", event => {

            if (!dragging) {
                return;
            }

            if (Math.abs(event.clientX - startX) > 2) {
                moved = true;
            }

            const delta = (event.clientX - startX) / pixelsPerSecond;

            clip.timeline = round2(Math.max(0, originalTimeline + delta));

            element.style.left = `${clip.timeline * pixelsPerSecond}px`;

            const lane = laneFromY(event.clientY);

            if (lane !== (clip.track || 0)) {
                clip.track = lane;
                element.style.setProperty("--lane", lane);
                moved = true;
            }
        });

        const finish = () => {

            if (!dragging) {
                return;
            }

            dragging = false;

            if (moved) {
                saveState();
                renderTimeline();
                setStatus("جای قطعه تغییر کرد.");
            }
        };

        element.addEventListener("pointerup", finish);
        element.addEventListener("pointercancel", finish);
    }

    function setupHandle(handle, element, clip, side) {

        let dragging = false;
        let startX = 0;
        let originalStart = 0;
        let originalEnd = 0;
        let originalTimeline = 0;

        handle.addEventListener("pointerdown", event => {

            event.preventDefault();
            event.stopPropagation();

            selectClip(clip);

            dragging = true;
            startX = event.clientX;
            originalStart = clip.start;
            originalEnd = clip.end;
            originalTimeline = clip.timeline;

            handle.setPointerCapture(event.pointerId);
        });

        handle.addEventListener("pointermove", event => {

            if (!dragging) {
                return;
            }

            const delta = (event.clientX - startX) / pixelsPerSecond;

            if (side === "left") {

                // لبه‌ی چپ همراه با شروع برش جابه‌جا می‌شود تا محتوای قطعه سر جایش بماند
                const lowest = Math.max(0, originalStart - originalTimeline);
                const highest = originalEnd - MIN_CLIP;

                const newStart = round2(clamp(originalStart + delta, lowest, highest));

                clip.timeline = round2(originalTimeline + (newStart - originalStart));
                clip.start = newStart;

            } else {

                clip.end = round2(
                    clamp(
                        originalEnd + delta,
                        clip.start + MIN_CLIP,
                        clip.song.duration
                    )
                );
            }

            updateClipElement(element, clip);
            updateInspector();
        });

        const finish = () => {

            if (!dragging) {
                return;
            }

            dragging = false;

            saveState();
            renderTimeline();

            setStatus("برش قطعه تغییر کرد.");
        };

        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", finish);
    }


    /* ---------- تنظیمات قطعه ---------- */

    const inspectorInputs = [clipStart, clipEnd, fadeIn, fadeOut, volume, speed, pitch, pan, echo, reverb, bass, treble, reverse];

    function updateLabels() {

        fadeInValue.textContent = `${toFa(Number(fadeIn.value))} ثانیه`;
        fadeOutValue.textContent = `${toFa(Number(fadeOut.value))} ثانیه`;
        volumeValue.textContent = `${toFa(Math.round(volume.value * 100))}٪`;
        speedValue.textContent = `${toFa(Number(speed.value).toFixed(2))}×`;
        pitchValue.textContent = `${toFa(Number(pitch.value).toFixed(1))} نیم‌پرده`;
        panValue.textContent = Number(pan.value) === 0 ? "مرکز" : (Number(pan.value) < 0 ? `${toFa(Math.abs(Number(pan.value) * 100).toFixed(0))}٪ چپ` : `${toFa((Number(pan.value) * 100).toFixed(0))}٪ راست`);
        echoValue.textContent = `${toFa(Math.round(Number(echo.value) * 100))}٪`;
        reverbValue.textContent = `${toFa(Math.round(Number(reverb.value) * 100))}٪`;
        bassValue.textContent = `${toFa(Number(bass.value).toFixed(0))} dB`;
        trebleValue.textContent = `${toFa(Number(treble.value).toFixed(0))} dB`;
    }

    function updateInspector() {

        const enabled = Boolean(selectedClip);

        inspectorInputs.forEach(input => {
            input.disabled = !enabled;
        });

        if (!selectedClip) {

            clipName.textContent = "قطعه‌ای انتخاب نشده";

            clipStart.value = 0;
            clipEnd.value = 10;
            fadeIn.value = 0;
            fadeOut.value = 0;
            volume.value = 1;
            speed.value = 1;
            pitch.value = 0;
            pan.value = 0;
            echo.value = 0;
            reverb.value = 0;
            bass.value = 0;
            treble.value = 0;
            reverse.checked = false;

            updateLabels();

            return;
        }

        const dur = clipDuration(selectedClip);
        const maxFade = Math.max(0.1, Math.min(10, Math.floor(dur * 10) / 10));

        clipName.textContent = selectedClip.song.name;

        clipStart.value = round2(selectedClip.start);
        clipEnd.value = round2(selectedClip.end);

        clipStart.max = selectedClip.song.duration;
        clipEnd.max = selectedClip.song.duration;

        fadeIn.max = maxFade;
        fadeOut.max = maxFade;

        fadeIn.value = selectedClip.fadeIn;
        fadeOut.value = selectedClip.fadeOut;
        volume.value = selectedClip.volume;
        speed.value = selectedClip.speed ?? 1;
        pitch.value = selectedClip.pitch ?? 0;
        pan.value = selectedClip.pan ?? 0;
        echo.value = selectedClip.echo ?? 0;
        reverb.value = selectedClip.reverb ?? 0;
        bass.value = selectedClip.bass ?? 0;
        treble.value = selectedClip.treble ?? 0;
        reverse.checked = Boolean(selectedClip.reverse);

        updateLabels();
    }

    function applyTrim() {

        if (!selectedClip) {
            return;
        }

        const clip = selectedClip;
        const dur = clip.song.duration;

        let start = parseFloat(clipStart.value);
        let end = parseFloat(clipEnd.value);

        if (!Number.isFinite(start)) {
            start = clip.start;
        }

        if (!Number.isFinite(end)) {
            end = clip.end;
        }

        start = clamp(start, 0, Math.max(0, dur - MIN_CLIP));
        end = clamp(end, start + MIN_CLIP, dur);

        clip.start = round2(start);
        clip.end = round2(end);

        saveState();
        renderTimeline();
        updateInspector();

        setStatus("برش قطعه تغییر کرد.");
    }

    [clipStart, clipEnd].forEach(input => {
        input.addEventListener("change", applyTrim);
    });

    function applySliders() {

        if (!selectedClip) {
            return;
        }

        selectedClip.fadeIn = Number(fadeIn.value);
        selectedClip.fadeOut = Number(fadeOut.value);
        selectedClip.volume = Number(volume.value);
        selectedClip.speed = Number(speed.value);
        selectedClip.pitch = Number(pitch.value);
        selectedClip.pan = Number(pan.value);
        selectedClip.echo = Number(echo.value);
        selectedClip.reverb = Number(reverb.value);
        selectedClip.bass = Number(bass.value);
        selectedClip.treble = Number(treble.value);
        selectedClip.reverse = Boolean(reverse.checked);

        updateLabels();
        renderTimeline();
    }

    [fadeIn, fadeOut, volume, speed, pitch, pan, echo, reverb, bass, treble].forEach(input => {

        input.addEventListener("input", applySliders);

        input.addEventListener("change", () => {

            if (!selectedClip) {
                return;
            }

            applySliders();
            saveState();
        });
    });



    reverse.addEventListener("change", () => {
        if (!selectedClip) return;
        applySliders();
        saveState();
    });

    /* ---------- ساخت صدا (مشترک بین پخش و خروجی) ---------- */

    const reversedBufferCache = new WeakMap();
    const reverbBufferCache = new WeakMap();

    function getReversedBuffer(ctx, buffer) {
        let cache = reversedBufferCache.get(ctx);
        if (!cache) {
            cache = new WeakMap();
            reversedBufferCache.set(ctx, cache);
        }
        if (cache.has(buffer)) return cache.get(buffer);

        const reversed = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
            const src = buffer.getChannelData(ch);
            const dst = reversed.getChannelData(ch);
            for (let i = 0, j = src.length - 1; i < src.length; i++, j--) dst[i] = src[j];
        }
        cache.set(buffer, reversed);
        return reversed;
    }

    function getReverbBuffer(ctx) {
        if (reverbBufferCache.has(ctx)) return reverbBufferCache.get(ctx);
        const duration = 1.8;
        const length = Math.floor(ctx.sampleRate * duration);
        const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
        for (let ch = 0; ch < impulse.numberOfChannels; ch++) {
            const data = impulse.getChannelData(ch);
            for (let i = 0; i < length; i++) {
                const decay = Math.pow(1 - i / length, 2.2);
                data[i] = (Math.random() * 2 - 1) * decay;
            }
        }
        reverbBufferCache.set(ctx, impulse);
        return impulse;
    }

    function scheduleClip(ctx, clip, origin) {
        const source = ctx.createBufferSource();
        const originalBuffer = clip.song.buffer;
        source.buffer = clip.reverse ? getReversedBuffer(ctx, originalBuffer) : originalBuffer;

        const gain = ctx.createGain();
        const low = ctx.createBiquadFilter();
        low.type = "lowshelf";
        low.frequency.value = 180;
        low.gain.value = clamp(Number(clip.bass) || 0, -12, 12);

        const high = ctx.createBiquadFilter();
        high.type = "highshelf";
        high.frequency.value = 3500;
        high.gain.value = clamp(Number(clip.treble) || 0, -12, 12);

        const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        if (panner) panner.pan.value = clamp(Number(clip.pan) || 0, -1, 1);

        const dur = clipDuration(clip);
        const t0 = origin + clip.timeline;
        const rate = getPlaybackRate(clip);
        const sourceDur = Math.max(0.001, clip.end - clip.start);
        const fi = Math.min(clip.fadeIn, dur);
        const fo = Math.min(clip.fadeOut, Math.max(0, dur - fi));
        const g = gain.gain;
        const volume = clamp(Number(clip.volume) || 0, 0, 1);

        source.playbackRate.setValueAtTime(rate, t0);
        g.setValueAtTime(fi > 0 ? 0 : volume, t0);
        if (fi > 0) g.linearRampToValueAtTime(volume, t0 + fi);
        if (fo > 0) {
            g.setValueAtTime(volume, t0 + dur - fo);
            g.linearRampToValueAtTime(0, t0 + dur);
        }

        source.connect(gain);
        gain.connect(low);
        low.connect(high);
        if (panner) high.connect(panner);
        const processed = panner || high;
        processed.connect(ctx.destination);

        const echoAmount = clamp(Number(clip.echo) || 0, 0, 1);
        if (echoAmount > 0) {
            const delay = ctx.createDelay(2);
            const feedback = ctx.createGain();
            const echoGain = ctx.createGain();
            delay.delayTime.value = 0.28;
            feedback.gain.value = 0.35;
            echoGain.gain.value = echoAmount * 0.55;
            processed.connect(delay);
            delay.connect(feedback);
            feedback.connect(delay);
            delay.connect(echoGain);
            echoGain.connect(ctx.destination);
        }

        const reverbAmount = clamp(Number(clip.reverb) || 0, 0, 1);
        if (reverbAmount > 0) {
            const convolver = ctx.createConvolver();
            const reverbGain = ctx.createGain();
            convolver.buffer = getReverbBuffer(ctx);
            reverbGain.gain.value = reverbAmount * 0.45;
            processed.connect(convolver);
            convolver.connect(reverbGain);
            reverbGain.connect(ctx.destination);
        }

        source.start(t0, clip.reverse ? Math.max(0, originalBuffer.duration - clip.end) : clip.start, sourceDur);
        return source;
    }

    /* ---------- پخش ---------- */

    function stopPlayback(silent) {

        playToken++;

        cancelAnimationFrame(rafId);

        playingSources.forEach(source => {
            try {
                source.stop();
            } catch {}
        });

        playingSources = [];

        if (audioContext) {
            try {
                audioContext.close();
            } catch {}
        }

        audioContext = null;

        playBtn.textContent = "▶ پخش";

        playerProgress.style.width = "0%";
        playhead.style.left = "0px";
        currentTime.textContent = "00:00";

        if (!silent) {
            setStatus("پخش متوقف شد.");
        }
    }

    function playRemix() {

        if (!clips.length) {
            setStatus("ابتدا یک قطعه به ریمیکس اضافه کن.");
            return;
        }

        stopPlayback(true);

        const Ctx = window.AudioContext || window.webkitAudioContext;
        const ctx = new Ctx();

        audioContext = ctx;

        if (ctx.state === "suspended") {
            ctx.resume();
        }

        // همه‌ی بافرها از قبل دیکد شده‌اند، پس همه‌ی قطعه‌ها نسبت به یک نقطه‌ی شروع زمان‌بندی می‌شوند
        const startTime = ctx.currentTime + 0.1;

        clips.forEach(clip => {
            playingSources.push(scheduleClip(ctx, clip, startTime));
        });

        const total = totalDuration();
        const token = ++playToken;

        playBtn.textContent = "■ توقف";

        setStatus("در حال پخش ریمیکس...");

        const tick = () => {

            if (token !== playToken || audioContext !== ctx) {
                return;
            }

            const elapsed = Math.max(0, ctx.currentTime - startTime);

            if (elapsed >= total) {
                stopPlayback(true);
                setStatus("پخش ریمیکس تمام شد.");
                return;
            }

            const x = elapsed * pixelsPerSecond;

            playerProgress.style.width = `${(elapsed / total) * 100}%`;
            playhead.style.left = `${x}px`;
            currentTime.textContent = formatTime(elapsed);

            if (x > timeline.scrollLeft + timeline.clientWidth - 40 || x < timeline.scrollLeft) {
                timeline.scrollLeft = Math.max(0, x - 40);
            }

            rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
    }

    playBtn.addEventListener("click", () => {
        if (audioContext) {
            stopPlayback(false);
        } else {
            playRemix();
        }
    });


    /* ---------- بزرگ‌نمایی ---------- */

    function setZoom(value) {

        zoom = clamp(value, 50, 250);
        pixelsPerSecond = BASE_PPS * zoom / 100;

        zoomText.textContent = `${toFa(zoom)}٪`;

        renderTimeline();
    }

    $("zoomIn").addEventListener("click", () => setZoom(zoom + 25));
    $("zoomOut").addEventListener("click", () => setZoom(zoom - 25));

    $("back").addEventListener("click", undo);
    $("forward").addEventListener("click", redo);


    /* ---------- ذخیره ریمیکس در بک‌اند ---------- */

    saveRemixBtn.addEventListener("click", saveRemix);

    async function saveRemix() {

        if (!clips.length) {
            setStatus("ابتدا حداقل یک قسمت به ریمیکس اضافه کن.");
            return;
        }

        if (clips.some(c => !c.song.filename)) {
            setStatus("بعضی آهنگ‌ها روی بک‌اند ذخیره نشده‌اند؛ بعد از روشن کردن سرور دوباره آپلودشان کن، بعد ریمیکس را ذخیره کن.");
            return;
        }

        const name = window.prompt(
            "نام ریمیکس را وارد کن:",
            "ریمیکس جدید"
        );

        if (name === null) {
            return;
        }

        const remixName = name.trim() || "ریمیکس بدون نام";

        saveRemixBtn.disabled = true;
        setStatus("در حال ذخیره ریمیکس در بک‌اند...");

        try {

            const data = JSON.parse(serializeClips());

            const response = await fetch(`${API_BASE}/api/remixes`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    name: remixName,
                    data: data
                })
            });

            if (!response.ok) {
                throw new Error(`Save remix failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success) {
                throw new Error(result.message || "Save remix failed");
            }

            setStatus(`ریمیکس «${remixName}» با موفقیت ذخیره شد.`);

        } catch (error) {

            console.error("Save remix error:", error);
            setStatus("ذخیره ریمیکس انجام نشد. اتصال بک‌اند را بررسی کن.");

        } finally {

            saveRemixBtn.disabled = false;
        }
    }


    /* ---------- خروجی WAV ---------- */

    exportBtn.addEventListener("click", exportRemix);

    async function exportRemix() {

        if (!clips.length) {
            setStatus("ابتدا قطعه‌ای به ریمیکس اضافه کن.");
            return;
        }

        exportBtn.disabled = true;

        setStatus("در حال ساخت خروجی...");

        try {

            const sampleRate = 44100;

            const Offline =
                window.OfflineAudioContext ||
                window.webkitOfflineAudioContext;

            const offline = new Offline(
                2,
                Math.max(1, Math.ceil(totalDuration() * sampleRate)),
                sampleRate
            );

            clips.forEach(clip => scheduleClip(offline, clip, 0));

            const rendered = await offline.startRendering();

            const blob = new Blob(
                [audioBufferToWav(rendered)],
                { type: "audio/wav" }
            );

            const url = URL.createObjectURL(blob);

            const a = document.createElement("a");

            a.href = url;
            a.download = "rhythm-line-remix.wav";

            document.body.appendChild(a);
            a.click();
            a.remove();

            setTimeout(() => URL.revokeObjectURL(url), 15000);

            setStatus("ریمیکس با موفقیت خروجی گرفته شد.");

        } catch (error) {

            console.error(error);

            setStatus("خروجی گرفتن از ریمیکس انجام نشد.");

        } finally {

            exportBtn.disabled = false;
        }
    }

    function audioBufferToWav(buffer) {

        const numberOfChannels = buffer.numberOfChannels;
        const sampleRate = buffer.sampleRate;
        const bitDepth = 16;
        const samples = buffer.length;

        const blockAlign = numberOfChannels * bitDepth / 8;
        const byteRate = sampleRate * blockAlign;
        const dataSize = samples * blockAlign;

        const arrayBuffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(arrayBuffer);

        writeString(view, 0, "RIFF");
        view.setUint32(4, 36 + dataSize, true);
        writeString(view, 8, "WAVE");
        writeString(view, 12, "fmt ");
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, numberOfChannels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, byteRate, true);
        view.setUint16(32, blockAlign, true);
        view.setUint16(34, bitDepth, true);
        writeString(view, 36, "data");
        view.setUint32(40, dataSize, true);

        const channels = [];

        for (let channel = 0; channel < numberOfChannels; channel++) {
            channels.push(buffer.getChannelData(channel));
        }

        let offset = 44;

        for (let i = 0; i < samples; i++) {

            for (let channel = 0; channel < numberOfChannels; channel++) {

                const sample = Math.max(-1, Math.min(1, channels[channel][i]));

                view.setInt16(
                    offset,
                    sample < 0 ? sample * 0x8000 : sample * 0x7FFF,
                    true
                );

                offset += 2;
            }
        }

        return arrayBuffer;
    }

    function writeString(view, offset, string) {

        for (let i = 0; i < string.length; i++) {
            view.setUint8(offset + i, string.charCodeAt(i));
        }
    }


    /* ---------- میان‌برهای صفحه‌کلید ---------- */

    document.addEventListener("keydown", event => {

        const tag = event.target.tagName;
        const typing =
            tag === "TEXTAREA" ||
            (tag === "INPUT" &&
                (event.target.type === "number" || event.target.type === "text"));

        const key = event.key.toLowerCase();

        if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {

            if (typing) {
                return;
            }

            event.preventDefault();

            if (key === "y" || event.shiftKey) {
                redo();
            } else {
                undo();
            }

            return;
        }

        if (typing || event.ctrlKey || event.metaKey || event.altKey) {
            return;
        }

        if (event.code === "Space" && tag !== "BUTTON") {
            event.preventDefault();
            playBtn.click();
        }

        if (event.key === "Delete" && selectedClip) {
            event.preventDefault();
            deleteSelected();
        }
    });


    /* ---------- ریمیکس‌های ذخیره‌شده ---------- */

    async function loadSavedRemixes() {
        savedRemixesList.innerHTML = '<div class="empty">در حال دریافت ریمیکس‌های ذخیره‌شده...</div>';

        try {
            const response = await fetch(`${API_BASE}/api/remixes`);

            if (!response.ok) {
                throw new Error(`Remixes request failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success || !Array.isArray(result.remixes)) {
                throw new Error("Invalid remixes response");
            }

            savedRemixesList.innerHTML = "";

            if (!result.remixes.length) {
                savedRemixesList.innerHTML =
                    '<div class="empty">هنوز هیچ ریمیکسی ذخیره نشده است.</div>';
                return;
            }

            result.remixes.forEach(remix => {
                const item = document.createElement("div");
                item.className = "saved-remix";

                const info = document.createElement("div");
                info.className = "saved-remix-info";

                const name = document.createElement("strong");
                name.className = "saved-remix-name";
                name.textContent = remix.name;

                const date = document.createElement("span");
                date.className = "saved-remix-date";
                date.textContent = remix.created_at || "";

                info.appendChild(name);
                info.appendChild(date);

                const actions = document.createElement("div");
                actions.className = "saved-remix-actions";

                const openBtn = document.createElement("button");
                openBtn.className = "saved-remix-open";
                openBtn.textContent = "باز کردن";
                openBtn.addEventListener("click", () => loadSavedRemix(remix.id));

                const deleteBtn = document.createElement("button");
                deleteBtn.className = "saved-remix-delete";
                deleteBtn.textContent = "حذف";
                deleteBtn.addEventListener("click", () => deleteSavedRemix(remix.id, remix.name));

                actions.appendChild(openBtn);
                actions.appendChild(deleteBtn);

                item.appendChild(info);
                item.appendChild(actions);

                savedRemixesList.appendChild(item);
            });

        } catch (error) {
            console.error("Load remixes error:", error);
            savedRemixesList.innerHTML =
                '<div class="empty">دریافت ریمیکس‌های ذخیره‌شده انجام نشد.</div>';
        }
    }


    async function loadSavedRemix(id) {
        try {
            setStatus("در حال باز کردن ریمیکس ذخیره‌شده...");

            if (!songs.length) {
                await loadBackendSongs();
            }

            const response = await fetch(`${API_BASE}/api/remixes/${id}`);

            if (!response.ok) {
                throw new Error(`Remix request failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success || !result.remix || !Array.isArray(result.remix.data)) {
                throw new Error("Invalid remix response");
            }

            const missingSongs = result.remix.data.filter(
                clip => !songs.some(song => song.id === clip.songId)
            );

            if (missingSongs.length) {
                setStatus("یکی از آهنگ‌های این ریمیکس در بک‌اند پیدا نشد.");
                return;
            }

            if (audioContext) {
                stopPlayback(true);
            }

            clips = result.remix.data
                .map(clip => ({
                    ...clip,
                    track: clip.track || 0,
                    song: songs.find(song => song.id === clip.songId)
                }))
                .filter(clip => clip.song);

            selectedClip = clips[0] || null;

            undoStack = [];
            undoIndex = -1;
            saveState();

            renderTimeline();
            updateInspector();

            showStudio();

            setStatus(`ریمیکس «${result.remix.name}» با موفقیت باز شد.`);

        } catch (error) {
            console.error("Load remix error:", error);
            setStatus("باز کردن ریمیکس انجام نشد.");
        }
    }


    async function deleteSavedRemix(id, name) {
        const confirmed = window.confirm(
            `ریمیکس «${name}» حذف شود؟`
        );

        if (!confirmed) {
            return;
        }

        try {
            const response = await fetch(`${API_BASE}/api/remixes/${id}`, {
                method: "DELETE"
            });

            if (!response.ok) {
                throw new Error(`Delete remix failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success) {
                throw new Error(result.message || "Delete remix failed");
            }

            await loadSavedRemixes();
            setStatus(`ریمیکس «${name}» حذف شد.`);

        } catch (error) {
            console.error("Delete remix error:", error);
            setStatus("حذف ریمیکس انجام نشد.");
        }
    }


    function showSavedRemixes() {
        savedRemixesSection.style.display = "block";
        document.querySelector(".studio").style.display = "none";
        aiPanel.style.display = "none";

        savedRemixesNav.classList.add("active");
        studioNav.classList.remove("active");

        loadSavedRemixes();
    }


    function showStudio() {
        savedRemixesSection.style.display = "none";
        document.querySelector(".studio").style.display = "";
        aiPanel.style.display = "";

        savedRemixesNav.classList.remove("active");
        studioNav.classList.add("active");
    }


    savedRemixesNav.addEventListener("click", event => {
        event.preventDefault();
        showSavedRemixes();
    });


    studioNav.addEventListener("click", event => {
        event.preventDefault();
        showStudio();
    });


    /* ---------- بارگذاری آهنگ‌های ذخیره‌شده در بک‌اند ---------- */

    async function loadBackendSongs() {

        try {

            setStatus("در حال دریافت آهنگ‌های ذخیره‌شده از بک‌اند...");

            const response = await fetch(`${API_BASE}/api/songs`);

            if (!response.ok) {
                throw new Error(`Songs request failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success || !Array.isArray(result.songs)) {
                throw new Error("Invalid songs response");
            }

            let added = 0;
            let failed = 0;

            for (const item of result.songs) {

                const stableId = item.id || item.filename || item.name;

                if (songs.some(song => song.id === stableId)) {
                    continue;
                }

                try {

                    const audioResponse = await fetch(
                        `${API_BASE}${item.url}`
                    );

                    if (!audioResponse.ok) {
                        throw new Error(`Audio request failed: ${audioResponse.status}`);
                    }

                    const arrayBuffer = await audioResponse.arrayBuffer();
                    const buffer = await decodeArrayBuffer(arrayBuffer);

                    if (!(buffer.duration > 0)) {
                        throw new Error("empty audio");
                    }

                    songs.push(await buildSong({
                        id: stableId,
                        name: item.name,
                        filename: item.filename || item.name,
                        url: `${API_BASE}${item.url}`,
                        buffer
                    }));

                    added++;

                } catch (error) {
                    console.error("Backend song load error:", item, error);
                    failed++;
                }
            }

            renderLibrary();

            if (!selectedSong && songs.length) {
                selectSong(songs[0]);
            }

            if (added && failed) {
                setStatus(
                    `${toFa(added)} آهنگ از بک‌اند بارگذاری شد؛ ${toFa(failed)} فایل قابل خواندن نبود.`
                );
            } else if (added) {
                setStatus(`${toFa(added)} آهنگ ذخیره‌شده از بک‌اند بارگذاری شد.`);
            } else if (failed) {
                setStatus("آهنگ‌های ذخیره‌شده در بک‌اند قابل بارگذاری نبودند.");
            } else if (songs.length) {
                setStatus("آهنگ‌های ذخیره‌شده آماده هستند.");
            } else {
                setStatus("در بک‌اند هنوز آهنگی ذخیره نشده است.");
            }

        } catch (error) {

            console.error("Backend library error:", error);
            setStatus("اتصال به بک‌اند برای دریافت کتابخانه برقرار نشد.");
        }
    }


    /* ---------- خطوط (لین‌ها) روی خط زمان ---------- */

    // دو لین A و B؛ برای کراس‌فید قطعه‌های همپوشان را روی لین‌های مختلف می‌گذاریم.

    function createLaneBackgrounds() {

        for (let lane = 1; lane >= 0; lane--) {

            const bg = document.createElement("div");

            bg.className = "lane-bg";
            bg.dataset.label = lane === 0 ? "A" : "B";
            bg.style.setProperty("--lane", lane);

            track.insertBefore(bg, track.firstChild);
        }
    }

    function laneFromY(clientY) {

        const cs = getComputedStyle(track);

        const top = parseFloat(cs.getPropertyValue("--lane-top")) || 26;
        const height = parseFloat(cs.getPropertyValue("--lane-h")) || 118;
        const gap = parseFloat(cs.getPropertyValue("--lane-gap")) || 12;

        const y = clientY - track.getBoundingClientRect().top;

        return y > top + height + gap / 2 ? 1 : 0;
    }


    /* ---------- دستیار هوش مصنوعی (ChatGPT از طریق بک‌اند) ---------- */

    // کلید OpenAI هرگز در مرورگر نیست؛ مرورگر فقط به بک‌اند خودت درخواست می‌دهد
    // و بک‌اند (فایل ai-route.js) با OpenAI صحبت می‌کند.

    const AI_CHIPS = [
        {
            label: "ریمیکس خودکار ۶۰ ثانیه‌ای",
            prompt: "یک ریمیکس حدود ۶۰ ثانیه‌ای از آهنگ‌های کتابخانه بساز؛ با شروع آرام و پرانرژی‌تر شدن تدریجی."
        },
        {
            label: "میکس DJ با کراس‌فید",
            prompt: "آهنگ‌ها را مثل یک میکس DJ پشت سر هم بچین؛ بین هر دو قطعه ۲ تا ۴ ثانیه همپوشانی با کراس‌فید روان بگذار."
        },
        {
            label: "فقط بخش‌های پرانرژی",
            prompt: "از هر آهنگ پرانرژی‌ترین بخش (مثل دراپ یا کورس) را پیدا کن و آن‌ها را کنار هم بچین."
        },
        {
            label: "ریمیکس آرام و سینمایی",
            prompt: "یک ریمیکس آرام و سینمایی بساز؛ با فید طولانی و بخش‌های کم‌انرژی."
        },
        {
            label: "ریمیکس فعلی را کوتاه کن",
            prompt: "ریمیکس فعلی را تقریباً نصف کن و فقط بهترین بخش‌ها را نگه دار."
        }
    ];

    let aiHistory = [];
    let aiBusy = false;
    let aiAbort = null;

    function addAiMessage(role, text, extraClass) {

        const hint = aiLog.querySelector(".ai-hint");

        if (hint) {
            hint.remove();
        }

        const item = document.createElement("div");

        item.className = `ai-msg ${role}${extraClass ? " " + extraClass : ""}`;
        item.textContent = text;

        aiLog.appendChild(item);
        aiLog.scrollTop = aiLog.scrollHeight;

        return item;
    }

    function addUndoButton(message, snapshotIndex) {

        const button = document.createElement("button");

        button.type = "button";
        button.className = "ai-undo";
        button.textContent = "↶ واگرد این تغییر";

        button.addEventListener("click", () => {

            // فقط وقتی تغییر هوش مصنوعی آخرین تغییر است، واگرد همان را برمی‌گرداند
            if (undoIndex === snapshotIndex) {
                undo();
            } else {
                setStatus("بعد از این تغییر، کارهای دیگری انجام شده؛ از دکمه‌ی واگرد بالای خط زمان استفاده کن.");
            }

            button.remove();
        });

        message.appendChild(document.createElement("br"));
        message.appendChild(button);
    }

    function setAiBusy(busy) {

        aiBusy = busy;

        aiSend.disabled = busy;
        aiInput.disabled = busy;
        aiCancel.hidden = !busy;

        aiChips.querySelectorAll("button").forEach(button => {
            button.disabled = busy;
        });
    }

    async function checkAiStatus() {

        try {

            const response = await fetch(`${API_BASE}/api/ai/status`);

            if (!response.ok) {
                throw new Error(`Status failed: ${response.status}`);
            }

            const data = await response.json();

            if (data.configured) {
                aiBadge.textContent = `✓ متصل · ${data.model}`;
                aiBadge.className = "ai-badge ok";
            } else {
                aiBadge.textContent = "⚠ کلید OpenAI روی سرور تنظیم نشده";
                aiBadge.className = "ai-badge warn";
            }

        } catch (error) {

            console.warn("AI status error:", error);

            aiBadge.textContent = "⚠ مسیر هوش مصنوعی در بک‌اند پیدا نشد";
            aiBadge.className = "ai-badge warn";
        }
    }

    function energyDigits(song) {

        if (!song.energy) {
            return "";
        }

        let digits = "";

        for (let i = 0; i < song.energy.length; i += 4) {

            let sum = 0;
            let count = 0;

            for (let j = i; j < Math.min(song.energy.length, i + 4); j++) {
                sum += song.energy[j];
                count++;
            }

            digits += Math.min(9, Math.round((sum / count) * 9));
        }

        return digits;
    }

    function libraryForAI() {

        return songs.slice(0, 30).map((song, index) => ({
            index,
            name: String(song.name).slice(0, 80),
            duration: Math.round(song.duration * 10) / 10,
            bpm: song.bpm || null,
            firstBeat: song.bpm ? Math.round(song.firstBeat * 100) / 100 : null,
            key: song.keyName || null,
            camelot: song.camelot || null,
            energy: energyDigits(song)
        }));
    }

    function timelineForAI() {

        return clips.slice(0, 60).map(clip => ({
            song: songs.indexOf(clip.song),
            from: round2(clip.start),
            to: round2(clip.end),
            at: round2(clip.timeline),
            lane: clip.track || 0,
            fade_in: round2(clip.fadeIn),
            fade_out: round2(clip.fadeOut),
            volume: round2(clip.volume),
            speed: round2(clip.speed ?? 1),
            pitch: round2(clip.pitch ?? 0),
            pan: round2(clip.pan ?? 0),
            echo: round2(clip.echo ?? 0),
            reverb: round2(clip.reverb ?? 0),
            bass: round2(clip.bass ?? 0),
            treble: round2(clip.treble ?? 0),
            reverse: Boolean(clip.reverse)
        }));
    }

    // پاسخ هوش مصنوعی هیچ‌وقت مستقیم اعمال نمی‌شود؛ همه‌ی مقدارها بررسی و محدود می‌شوند.
    function applyAiPlan(plan) {

        const rawClips = plan && Array.isArray(plan.clips) ? plan.clips.slice(0, 40) : [];

        const created = [];

        for (const raw of rawClips) {

            if (!raw || typeof raw !== "object") {
                continue;
            }

            const song = songs[Math.trunc(num(raw.song, -1))];

            if (!song) {
                continue;
            }

            let from = clamp(num(raw.from, 0), 0, Math.max(0, song.duration - 0.3));
            let to = clamp(num(raw.to, from + 10), from + 0.3, song.duration);

            // هم‌ترازی برش‌ها با بیت‌های آهنگ (اگر BPM تشخیص داده شده باشد)
            if (song.bpm > 0) {

                const beat = 60 / song.bpm;
                const first = song.firstBeat || 0;

                let qFrom = first + Math.round((from - first) / beat) * beat;
                let qTo = first + Math.round((to - first) / beat) * beat;

                while (qFrom < 0) {
                    qFrom += beat;
                }

                if (qTo - qFrom < beat) {
                    qTo = qFrom + beat;
                }

                if (qTo > song.duration) {
                    qTo = first + Math.floor((song.duration - first) / beat) * beat;
                }

                if (qTo - qFrom >= beat) {
                    from = qFrom;
                    to = qTo;
                }
            }

            const duration = to - from;
            const maxFade = Math.min(10, duration);

            created.push({
                id: uid(),
                songId: song.id,
                song,
                start: round2(from),
                end: round2(to),
                timeline: round2(Math.max(0, num(raw.at, 0))),
                track: num(raw.lane, 0) >= 1 ? 1 : 0,
                fadeIn: round2(clamp(num(raw.fade_in, 0), 0, maxFade)),
                fadeOut: round2(clamp(num(raw.fade_out, 0), 0, maxFade)),
                volume: clamp(num(raw.volume, 1), 0, 1),
                speed: clamp(num(raw.speed, 1), 0.25, 2),
                pitch: clamp(num(raw.pitch, 0), -12, 12),
                pan: clamp(num(raw.pan, 0), -1, 1),
                echo: clamp(num(raw.echo, 0), 0, 1),
                reverb: clamp(num(raw.reverb, 0), 0, 1),
                bass: clamp(num(raw.bass, 0), -12, 12),
                treble: clamp(num(raw.treble, 0), -12, 12),
                reverse: Boolean(raw.reverse)
            });
        }

        if (!created.length) {
            return 0;
        }

        if (audioContext) {
            stopPlayback(true);
        }

        clips = plan.mode === "append" ? clips.concat(created) : created;
        selectedClip = null;

        saveState();
        renderTimeline();
        updateInspector();

        timeline.scrollLeft = 0;

        return created.length;
    }

    async function sendAi(text) {

        text = String(text || "").trim();

        if (!text || aiBusy) {
            return;
        }

        if (!songs.length) {
            addAiMessage("error", "اول چند آهنگ به کتابخانه اضافه کن تا دستیار بتواند ریمیکس بسازد.");
            return;
        }

        addAiMessage("user", text);

        const pending = addAiMessage("ai", "در حال فکر کردن و چیدن ریمیکس ...", "pending");

        setAiBusy(true);

        const controller = new AbortController();

        aiAbort = controller;

        const timer = setTimeout(() => controller.abort("timeout"), 120000);

        try {

            const response = await fetch(`${API_BASE}/api/ai/remix`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    request: text,
                    history: aiHistory,
                    library: libraryForAI(),
                    timeline: timelineForAI()
                }),
                signal: controller.signal
            });

            let data = null;

            try {
                data = await response.json();
            } catch {}

            if (!response.ok || !data || !data.success) {
                throw new Error((data && data.message) || `خطای سرور (${response.status})`);
            }

            const count = applyAiPlan(data.plan);

            pending.remove();

            const reply = String((data.plan && data.plan.message) || "انجام شد.");

            const message = addAiMessage(
                "ai",
                count
                    ? `${reply}\n\n✅ ${toFa(count)} قطعه روی خط زمان قرار گرفت.`
                    : `${reply}\n\n(قطعه‌ای روی خط زمان اعمال نشد.)`
            );

            if (count) {
                addUndoButton(message, undoIndex);
                setStatus("ریمیکس پیشنهادی هوش مصنوعی روی خط زمان قرار گرفت.");
            }

            aiHistory.push(
                { role: "user", content: text },
                { role: "assistant", content: reply }
            );

            aiHistory = aiHistory.slice(-8);

        } catch (error) {

            pending.remove();

            let message;

            if (controller.signal.aborted) {
                message = controller.signal.reason === "timeout"
                    ? "پاسخ بیش از ۲ دقیقه طول کشید. دوباره تلاش کن."
                    : "درخواست لغو شد.";
            } else if (error instanceof TypeError) {
                message = "اتصال به بک‌اند برقرار نشد. مطمئن شو سرور روی localhost:3000 روشن است.";
            } else {
                message = error.message;
            }

            addAiMessage("error", message);

        } finally {

            clearTimeout(timer);

            aiAbort = null;

            setAiBusy(false);
        }
    }

    function initAi() {

        AI_CHIPS.forEach(chip => {

            const button = document.createElement("button");

            button.type = "button";
            button.className = "ai-chip";
            button.textContent = chip.label;

            button.addEventListener("click", () => sendAi(chip.prompt));

            aiChips.appendChild(button);
        });

        aiForm.addEventListener("submit", event => {

            event.preventDefault();

            const text = aiInput.value;

            aiInput.value = "";

            sendAi(text);
        });

        aiInput.addEventListener("keydown", event => {

            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                aiForm.requestSubmit();
            }
        });

        aiCancel.addEventListener("click", () => {
            if (aiAbort) {
                aiAbort.abort("user");
            }
        });

        checkAiStatus();
    }


    /* ---------- شروع ---------- */

    createLaneBackgrounds();
    renderLibrary();
    renderTimeline();
    updateInspector();
    saveState();
    initAi();

    // آهنگ‌هایی که قبلاً در بک‌اند ذخیره شده‌اند را هنگام باز شدن سایت می‌خوانیم.
    loadBackendSongs();

})();
