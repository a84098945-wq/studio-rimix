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

    function clipDuration(clip) {
        return clip.end - clip.start;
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
                volume: c.volume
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

                songs.push({
                    id: backendSong ? (backendSong.id || backendSong.filename || backendSong.name) : uid(),
                    name: file.name,
                    filename: backendSong ? backendSong.filename : null,
                    url: backendSong ? `${API_BASE}${backendSong.url}` : null,
                    buffer,
                    duration: buffer.duration,
                    peaks: computePeaks(buffer)
                });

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


    async function loadBackendSongs() {

        try {

            setStatus("در حال دریافت آهنگ‌های ذخیره‌شده...");

            const response = await fetch(`${API_BASE}/api/songs`);

            if (!response.ok) {
                throw new Error(`Songs request failed: ${response.status}`);
            }

            const result = await response.json();

            if (!result.success || !Array.isArray(result.songs)) {
                throw new Error("Invalid songs response");
            }

            for (const backendSong of result.songs) {

                if (songs.some(song => song.id === backendSong.id)) {
                    continue;
                }

                try {

                    const audioResponse = await fetch(
                        `${API_BASE}${backendSong.url}`
                    );

                    if (!audioResponse.ok) {
                        continue;
                    }

                    const arrayBuffer = await audioResponse.arrayBuffer();
                    const buffer = await decodeArrayBuffer(arrayBuffer);

                    songs.push({
                        id: backendSong.id,
                        name: backendSong.name,
                        filename: backendSong.filename,
                        url: `${API_BASE}${backendSong.url}`,
                        buffer,
                        duration: buffer.duration,
                        peaks: computePeaks(buffer)
                    });

                } catch (error) {
                    console.error("Backend song load error:", error);
                }
            }

            renderLibrary();

            if (!selectedSong && songs.length) {
                selectSong(songs[0]);
            } else {
                setStatus(
                    songs.length
                        ? "آهنگ‌های ذخیره‌شده آماده هستند."
                        : "برای ساخت ریمیکس، یک آهنگ اضافه کن."
                );
            }

        } catch (error) {

            console.error("Backend songs load error:", error);
            setStatus("اتصال به بک‌اند برای دریافت آهنگ‌ها برقرار نشد.");
        }
    }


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
                    <span>${formatTime(song.duration)}</span>
                </div>
            `;

            item.querySelector("strong").textContent = song.name;

            item.addEventListener("click", () => selectSong(song));

            library.appendChild(item);
        });
    }

    function selectSong(song) {

        selectedSong = song;

        currentName.textContent = song.name;
        currentInfo.textContent = `مدت آهنگ: ${formatTime(song.duration)}`;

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
            volume: 1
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

    const inspectorInputs = [clipStart, clipEnd, fadeIn, fadeOut, volume];

    function updateLabels() {

        fadeInValue.textContent = `${toFa(Number(fadeIn.value))} ثانیه`;
        fadeOutValue.textContent = `${toFa(Number(fadeOut.value))} ثانیه`;
        volumeValue.textContent = `${toFa(Math.round(volume.value * 100))}٪`;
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

        updateLabels();
    }

    [fadeIn, fadeOut, volume].forEach(input => {

        input.addEventListener("input", applySliders);

        input.addEventListener("change", () => {

            if (!selectedClip) {
                return;
            }

            applySliders();
            saveState();
        });
    });


    /* ---------- ساخت صدا (مشترک بین پخش و خروجی) ---------- */

    function scheduleClip(ctx, clip, origin) {

        const source = ctx.createBufferSource();
        source.buffer = clip.song.buffer;

        const gain = ctx.createGain();

        const dur = clipDuration(clip);
        const t0 = origin + clip.timeline;

        const fi = Math.min(clip.fadeIn, dur);
        const fo = Math.min(clip.fadeOut, dur - fi);

        const g = gain.gain;

        g.setValueAtTime(fi > 0 ? 0 : clip.volume, t0);

        if (fi > 0) {
            g.linearRampToValueAtTime(clip.volume, t0 + fi);
        }

        if (fo > 0) {
            g.setValueAtTime(clip.volume, t0 + dur - fo);
            g.linearRampToValueAtTime(0, t0 + dur);
        }

        source.connect(gain);
        gain.connect(ctx.destination);

        source.start(t0, clip.start, dur);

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
            tag === "INPUT" &&
            (event.target.type === "number" || event.target.type === "text");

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

            clips = result.remix.data
                .map(clip => ({
                    ...clip,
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

        savedRemixesNav.classList.add("active");
        studioNav.classList.remove("active");

        loadSavedRemixes();
    }


    function showStudio() {
        savedRemixesSection.style.display = "none";
        document.querySelector(".studio").style.display = "";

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

                    songs.push({
                        id: stableId,
                        name: item.name,
                        filename: item.filename || item.name,
                        url: `${API_BASE}${item.url}`,
                        buffer,
                        duration: buffer.duration,
                        peaks: computePeaks(buffer)
                    });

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


    /* ---------- شروع ---------- */

    renderLibrary();
    renderTimeline();
    updateInspector();
    saveState();

    // آهنگ‌هایی که قبلاً در بک‌اند ذخیره شده‌اند را هنگام باز شدن سایت می‌خوانیم.
    loadBackendSongs();

})();
