// ChromaBoost – webbplatsen. Före/efter-spelaren ritar samma video två gånger i WebGL: vänster om linjen med
// ChromaBoosts mättnad (samma matte som appen: luminans enligt Rec. 709), höger som originalet. En video, en ruta –
// så sidorna är alltid i exakt samma bild.
(() => {
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (id) => document.getElementById(id);
  const stage = $('stage'), canvas = $('canvas'), video = $('video'), poster = $('poster');
  const handle = $('handle'), divider = $('divider'), slider = $('strength');
  const output = $('strengthValue'), tagValue = $('tagValue');

  let split = 0.5;          // 0–1, var linjen står
  let saturation = 2.2;     // 1 = original
  let visible = true;

  // ---------------------------------------------------------------- WebGL
  const gl = canvas.getContext('webgl', { premultipliedAlpha: false, antialias: false });
  let program, uSat, uSplit, texture;

  if (gl) {
    const vs = `attribute vec2 p; varying vec2 uv;
      void main() { uv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;
    const fs = `precision mediump float; varying vec2 uv; uniform sampler2D t; uniform float sat; uniform float split;
      void main() {
        vec3 c = texture2D(t, uv).rgb;
        float l = dot(c, vec3(.2126, .7152, .0722));
        vec3 boosted = clamp(mix(vec3(l), c, sat), 0., 1.);
        gl_FragColor = vec4(uv.x < split ? boosted : c, 1.);
      }`;
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(program);
    gl.useProgram(program);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    uSat = gl.getUniformLocation(program, 'sat');
    uSplit = gl.getUniformLocation(program, 'split');
    texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  } else {
    // Ingen WebGL: visa videon själv med CSS-mättnad (utan delning).
    canvas.hidden = true;
    video.hidden = false;
    divider.hidden = true;
  }

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(stage.clientWidth * dpr), h = Math.round(stage.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function draw() {
    if (!gl || video.readyState < 2) return;
    resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    gl.uniform1f(uSat, saturation);
    gl.uniform1f(uSplit, split);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    stage.classList.add('ready');
  }

  // Varje ny videoruta ritas (requestVideoFrameCallback där det finns, annars varje skärmuppdatering).
  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    const onFrame = () => { if (visible) draw(); video.requestVideoFrameCallback(onFrame); };
    video.requestVideoFrameCallback(onFrame);
  } else {
    const loop = () => { if (visible && !video.paused) draw(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  // Spela bara när spelaren syns (sparar batteri och data).
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) video.play().catch(() => {}); else video.pause();
  }, { threshold: 0.1 }).observe(stage);

  // ---------------------------------------------------------------- Klipp
  function loadClip(name, animate) {
    const go = () => {
      poster.style.backgroundImage = stage.style.backgroundImage = `url(media/${name}.jpg)`;
      stage.classList.remove('ready');
      video.src = `media/${name}.mp4`;
      video.play().catch(() => {});
      video.addEventListener('loadeddata', () => { draw(); stage.classList.remove('switching'); }, { once: true });
    };
    if (animate && !reduceMotion) { stage.classList.add('switching'); setTimeout(go, 280); } else go();
  }

  document.querySelectorAll('#clips .clip').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      document.querySelectorAll('#clips .clip').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      loadClip(button.dataset.clip, true);
    });
  });

  // ---------------------------------------------------------------- Vågorna (samma matte som appens ColorWave.cs)
  const wave = (() => {
    const W = 600, H = 140, el = $('wave'), ctx = el.getContext('2d');
    const palette = [[.898, .282, .302], [.969, .42, .082], [1, .773, .239], [.275, .655, .345], [0, .635, .78], [0, .565, 1], [.557, .306, .776], [.769, .604, .424]];
    el.width = W; el.height = H;
    const image = ctx.createImageData(W, H), column = new Float32Array(H * 3);
    let value = 0, shown = 0, energy = 1, phase = 0, last = 0, seen = false;

    function paint() {
      const d = image.data; d.fill(0);
      for (let x = 0; x < W; x++) {
        column.fill(0);
        const u = x / (W - 1), sat = u * 3, past = Math.min(1, Math.max(0, (sat * 100 - shown) / 14)), lit = 1 - .86 * past;
        const height = H * (.035 + .3 * Math.pow(u, .85)) * (1 + energy * .45) * (1 - .35 * past);
        for (let k = 0; k < 8; k++) {
          const p = palette[k], l = p[0] * .2126 + p[1] * .7152 + p[2] * .0722, a = k * .82;
          const center = H * .53 + height * (.62 * Math.sin(u * (5.2 + k * .33) - phase * (.55 + k * .035) + a) + .38 * Math.sin(u * (9.5 - k * .4) + phase * (.38 + k * .05) + a * 2.1));
          const twist = .5 + .5 * Math.sin(u * 6.5 + phase * .5 + k * 1.7), soft = 2.2 + u * (7 + 15 * twist) * (1 + energy * .3);
          const strength = lit * (.55 + .4 * twist), side = k & 1 ? 1 : -1, end = Math.min(H, center + soft * 4.2 + 3);
          for (let y = Math.max(0, Math.floor(center - soft * 4.2 - 3)); y < end; y++) {
            const e = (y - center) * side, g = strength * (e < 0 ? Math.exp(-e * e / 1.6) : Math.exp(-e / soft));
            if (g < .004) continue;
            for (let i = 0; i < 3; i++) {
              const color = Math.min(1, Math.max(0, l + sat * (p[i] - l)));
              column[y * 3 + i] = 1 - (1 - column[y * 3 + i]) * (1 - color * g);
            }
          }
        }
        for (let y = 0; y < H; y++) {
          const r = column[y * 3], g = column[y * 3 + 1], b = column[y * 3 + 2], m = Math.max(r, g, b);
          if (m < .004) continue;
          const o = (y * W + x) * 4;
          d[o] = 255 * r / m; d[o + 1] = 255 * g / m; d[o + 2] = 255 * b / m; d[o + 3] = 255 * m * Math.min(1, y / 14, (H - 1 - y) / 14);
        }
      }
      ctx.putImageData(image, 0, 0);
    }

    function tick(now) {
      if (!seen) return;
      requestAnimationFrame(tick);
      const dt = Math.min(.05, (now - last) / 1000);
      if (dt < .015) return; // skärmar med 240 Hz ska inte ge fyra gånger så mycket arbete
      last = now;
      energy *= Math.exp(-dt * 1.6); shown += (value - shown) * (1 - Math.exp(-dt * 14)); phase += dt * (.9 + energy * 3.2);
      paint();
    }

    // Ritas bara när vågorna syns. Med "minska rörelser" står de still och följer bara reglaget.
    if (!reduceMotion) new IntersectionObserver(([entry]) => {
      const start = entry.isIntersecting && !seen;
      seen = entry.isIntersecting;
      if (start) { last = performance.now(); requestAnimationFrame(tick); }
    }).observe(el);

    return { set(v) {
      energy = Math.min(1, energy + Math.abs(v - value) / 160); value = v;
      if (reduceMotion) { shown = v; energy = 0; paint(); }
    } };
  })();

  // ---------------------------------------------------------------- Styrka
  function setStrength(percent) {
    saturation = percent / 100;
    output.textContent = `${percent} %`;
    slider.setAttribute('aria-valuetext', `${percent} %`);
    tagValue.textContent = `${percent} %`;
    // Vågen och strecket är 10 px smalare än kortet på varje sida, som i appen.
    slider.parentElement.style.setProperty('--x', `calc(10px + (100% - 20px) * ${percent / 300})`);
    wave.set(percent);
    if (!gl) video.style.filter = `saturate(${saturation})`;
    draw();
  }
  slider.addEventListener('input', () => setStrength(Number(slider.value)));
  setStrength(Number(slider.value));

  // ---------------------------------------------------------------- Linjen
  function setSplit(value) {
    split = Math.max(0, Math.min(1, value));
    divider.style.left = `${split * 100}%`;
    handle.setAttribute('aria-valuenow', String(Math.round(split * 100)));
    draw();
  }

  let dragging = false;
  const fromEvent = (e) => { const r = stage.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
  stage.addEventListener('pointerdown', (e) => {
    dragging = true;
    stage.classList.add('dragging', 'touched');
    stage.setPointerCapture(e.pointerId);
    setSplit(fromEvent(e));
  });
  stage.addEventListener('pointermove', (e) => { if (dragging) setSplit(fromEvent(e)); });
  const stop = () => { dragging = false; stage.classList.remove('dragging'); };
  stage.addEventListener('pointerup', stop);
  stage.addEventListener('pointercancel', stop);
  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === 'ArrowLeft') { setSplit(split - step); e.preventDefault(); }
    if (e.key === 'ArrowRight') { setSplit(split + step); e.preventDefault(); }
    if (e.key === 'Home') { setSplit(0); e.preventDefault(); }
    if (e.key === 'End') { setSplit(1); e.preventDefault(); }
    stage.classList.add('touched');
  });

  // Första gången spelaren syns: linjen sveper en gång över bilden och stannar i mitten.
  if (!reduceMotion) {
    let swept = false;
    new IntersectionObserver(([entry], observer) => {
      if (!entry.isIntersecting || swept) return;
      swept = true;
      observer.disconnect();
      const start = performance.now() + 1500, duration = 2200;
      const ease = (t) => 1 - Math.pow(1 - t, 3);
      const tick = (now) => {
        if (stage.classList.contains('touched')) return;
        const t = Math.max(0, Math.min(1, (now - start) / duration));
        // 0,5 → 0,82 → 0,18 → 0,5
        const path = t < 0.3 ? 0.5 + 0.32 * ease(t / 0.3)
          : t < 0.7 ? 0.82 - 0.64 * ease((t - 0.3) / 0.4)
          : 0.18 + 0.32 * ease((t - 0.7) / 0.3);
        setSplit(path);
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, { threshold: 0.6 }).observe(stage);
  }

  addEventListener('resize', draw);
  loadClip('clip2', false);

  // ---------------------------------------------------------------- Skrivbordet: byt foto och menyrad
  // På telefoner syns bara en del av skärmen. Börja i mitten: där är motivet i alla foton, och klockan.
  const screenBox = document.querySelector('.desk');
  const center = () => { screenBox.scrollLeft = (screenBox.scrollWidth - screenBox.clientWidth) / 2; };
  center();
  matchMedia('(max-width: 640px)').addEventListener('change', center);

  const desk = { scene: 'aurora', bar: 'match' };
  document.querySelectorAll('#scenes button, #bars button').forEach((button) => {
    button.addEventListener('click', () => {
      button.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
      Object.assign(desk, button.dataset);
      const photo = new Image(), bar = new Image();
      photo.src = `media/bg-${desk.scene}.webp`;
      bar.src = `media/bar-${desk.scene}-${desk.bar}.webp`;
      const wanted = bar.src;
      // Båda byts samtidigt, så att raden aldrig ligger på fel foto.
      Promise.all([photo.decode(), bar.decode()]).then(() => {
        if (!wanted.endsWith(`bar-${desk.scene}-${desk.bar}.webp`)) return; // något annat valdes under tiden
        $('deskPhoto').src = photo.src;
        $('deskPhoto').alt = `Desktop background: ${document.querySelector('#scenes [aria-pressed="true"]').textContent}`;
        $('deskBar').src = bar.src;
      }).catch(() => {});
    });
  });

  // ---------------------------------------------------------------- Sidan
  const nav = $('nav');
  addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 8), { passive: true });
})();
