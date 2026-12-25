// Earth, Moon and Sun diagram. Distances are compressed, and the differences in
// distance exaggerated, so that perigee and perihelion are visible to the eye.
import * as THREE from "three";
import { MOON_MEAN_KM } from "./tide.js";

const RAD = Math.PI / 180;
const TEX = "https://cdn.jsdelivr.net/gh/mrdoob/three.js@r170/examples/textures/planets/";
const MOON_R = 4, MOON_EXAG = 3.2; // scene radius of the mean orbit; exaggeration of distance changes
const SUN_R = 7.3, SUN_EXAG = 8;
const J2000 = Date.UTC(2000, 0, 1, 12);
const SF = { lat: 37.8, lon: -122.45 };

const dir = (lonDeg, r = 1) => new THREE.Vector3(Math.cos(lonDeg * RAD) * r, 0, -Math.sin(lonDeg * RAD) * r);

export class SpaceScene {
  constructor(canvas, labelsEl) {
    this.canvas = canvas;
    this.labelsEl = labelsEl;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.1));
    this.sunLight = new THREE.DirectionalLight(0xffffff, 2.6);
    this.scene.add(this.sunLight);

    const loader = new THREE.TextureLoader();
    const tex = (file, mat) => loader.load(TEX + file, (t) => { t.colorSpace = THREE.SRGBColorSpace; mat.map = t; mat.color.set(0xffffff); mat.needsUpdate = true; }, undefined, () => {});

    // Earth: tilted group, spinning mesh, a marker for San Francisco.
    this.tilt = new THREE.Group();
    this.tilt.rotation.x = -23.44 * RAD;
    const earthMat = new THREE.MeshStandardMaterial({ color: 0x2f6fb5, roughness: 0.9 });
    tex("earth_atmos_2048.jpg", earthMat);
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), earthMat);
    const sf = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff4d94 }));
    sf.position.set(Math.cos(SF.lat * RAD) * Math.cos(SF.lon * RAD), Math.sin(SF.lat * RAD), -Math.cos(SF.lat * RAD) * Math.sin(SF.lon * RAD)).multiplyScalar(1.01);
    this.sf = sf;
    this.earth.add(sf);
    this.tilt.add(this.earth);
    this.scene.add(this.tilt);

    // Ocean shell, deformed each frame by the Moon's and Sun's pull.
    this.shellGeo = new THREE.SphereGeometry(1, 48, 24);
    this.shellBase = this.shellGeo.attributes.position.array.slice();
    this.shell = new THREE.Mesh(this.shellGeo, new THREE.MeshBasicMaterial({ color: 0x338ced, transparent: true, opacity: 0.36, depthWrite: false }));
    this.scene.add(this.shell);

    const moonMat = new THREE.MeshStandardMaterial({ color: 0xbdbdbd, roughness: 1 });
    tex("moon_1024.jpg", moonMat);
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 32, 16), moonMat);
    this.scene.add(this.moon);

    this.sun = new THREE.Mesh(new THREE.SphereGeometry(0.55, 32, 16), new THREE.MeshBasicMaterial({ color: 0xffc233 }));
    this.scene.add(this.sun);
    this.sunGlow = new THREE.Mesh(new THREE.SphereGeometry(0.8, 32, 16), new THREE.MeshBasicMaterial({ color: 0xffc233, transparent: true, opacity: 0.22 }));
    this.scene.add(this.sunGlow);

    this.lineMat = new THREE.LineBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.7 });
    this.dashMat = new THREE.LineDashedMaterial({ color: 0x888888, dashSize: 0.12, gapSize: 0.1, transparent: true, opacity: 0.8 });
    const ring = (r, mat, n = 128) => {
      const pts = [];
      for (let i = 0; i <= n; i++) pts.push(dir((i / n) * 360, r));
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
      l.computeLineDistances();
      return l;
    };
    this.meanRing = ring(MOON_R, this.dashMat);
    this.scene.add(this.meanRing);
    this.orbit = new THREE.Line(new THREE.BufferGeometry(), this.lineMat);
    this.scene.add(this.orbit);
    this.sunLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), this.lineMat);
    this.moonLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), this.lineMat);
    this.scene.add(this.sunLine, this.moonLine);

    this.labels = {};
    // Markers for the nearest and farthest points of the Moon's current orbit.
    this.peri = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), new THREE.MeshBasicMaterial({ color: 0xe24d8b }));
    this.apo = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), new THREE.MeshBasicMaterial({ color: 0x8a8f98 }));
    this.scene.add(this.peri, this.apo);
    for (const k of ["moon", "sun", "sf", "mean", "peri", "apo"]) {
      const s = document.createElement("span");
      labelsEl.appendChild(s);
      this.labels[k] = s;
    }
    this.labels.sf.textContent = "San Francisco";
    this.labels.mean.textContent = "average distance";
    this.labels.peri.textContent = "closest";
    this.labels.apo.textContent = "farthest";
    this.spin = 0;
    this.lastFrame = performance.now();
    this.orbitKey = null;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Keep the whole orbit and the Sun in frame for wide and tall panels alike.
    const dist = 23 * Math.max(1, 1.45 / this.camera.aspect);
    // Shift the Earth into the gap between the story column and the side panel.
    const px = this.shiftPx ? this.shiftPx(w) : 0;
    const off = (px * 2 * dist * Math.tan((19 * Math.PI) / 180)) / h;
    // Look from the side that puts the winter Sun on the right of the frame.
    const az = (-110 * Math.PI) / 180, rh = dist * 0.47;
    const rx = Math.cos(az), rz = -Math.sin(az);
    this.camera.position.set(Math.sin(az) * rh - rx * off, dist * 0.88, Math.cos(az) * rh - rz * off);
    this.camera.lookAt(-rx * off, 0, -rz * off);
    this.small = w < 420;
    if (this.last) this.render(this.last.t, this.last.sky, this.last.skyAt, this.last.opts);
  }

  setTheme(theme) {
    const c = theme === "dark" ? 0x9aa3ad : 0x6b7480;
    this.lineMat.color.set(c);
    this.dashMat.color.set(c);
  }

  moonPos(s) { return dir(s.moonLon, MOON_R * (1 + ((s.moonKm - MOON_MEAN_KM) / MOON_MEAN_KM) * MOON_EXAG)); }

  /** t: epoch ms, s: sky(t), skyAt: function giving sky() at another time (to draw the current orbit). */
  /**
   * t: epoch ms, s: sky(t), skyAt: sky() at another time (to draw the current orbit).
   * opts.realSpin: show the Earth's true rotation. When time is moving by days per
   * second that rotation strobes, so otherwise the Earth turns slowly for show.
   */
  render(t, s, skyAt, opts = { realSpin: true }) {
    this.last = { t, sky: s, skyAt, opts };
    const now = performance.now(), dtReal = Math.min(100, now - this.lastFrame);
    this.lastFrame = now;
    const moon = this.moonPos(s);
    const sunDir = dir(s.sunLon);
    const sun = sunDir.clone().multiplyScalar(SUN_R * (1 + (s.sunAU - 1) * SUN_EXAG));
    this.moon.position.copy(moon);
    this.moon.lookAt(0, 0, 0);
    this.sun.position.copy(sun);
    this.sunGlow.position.copy(sun);
    this.sunLight.position.copy(sunDir.clone().multiplyScalar(20));
    this.sunLine.geometry.setFromPoints([sunDir.clone().multiplyScalar(1.5), sun.clone().sub(sunDir.clone().multiplyScalar(0.9))]);
    this.moonLine.geometry.setFromPoints([moon.clone().normalize().multiplyScalar(1.5), moon.clone().multiplyScalar(1 - 0.4 / moon.length())]);

    if (opts.realSpin) {
      // Greenwich faces right ascension GMST.
      const n = (t - J2000) / 86400e3;
      this.earth.rotation.y = ((280.46061837 + 360.98564736629 * n) % 360) * RAD;
    } else {
      this.spin += dtReal * 0.00025;
      this.earth.rotation.y = this.spin;
    }
    this.sf.visible = !!opts.realSpin;

    // The Moon's path over the surrounding 27.6 days, and its nearest and farthest points.
    const pts = [];
    let near = null, far = null;
    for (let i = 0; i <= 120; i++) {
      const p = this.moonPos(skyAt(t + (i / 120 - 0.5) * 27.55 * 86400e3));
      pts.push(p);
      const r = p.lengthSq();
      if (!near || r < near.lengthSq()) near = p;
      if (!far || r > far.lengthSq()) far = p;
    }
    this.orbit.geometry.setFromPoints(pts);
    this.peri.position.copy(near);
    this.apo.position.copy(far);

    // Equilibrium ocean shape: each body stretches the shell along its own axis.
    const m = moon.clone().normalize(), base = this.shellBase, pos = this.shellGeo.attributes.position.array;
    const km_ = 0.22 * s.moonPull, ks = 0.22 * s.sunPull;
    for (let i = 0; i < pos.length; i += 3) {
      const x = base[i], y = base[i + 1], z = base[i + 2];
      const cm = x * m.x + z * m.z, cs = x * sunDir.x + z * sunDir.z;
      const r = 1.16 + km_ * (1.5 * cm * cm - 0.5) + ks * (1.5 * cs * cs - 0.5);
      pos[i] = x * r; pos[i + 1] = y * r; pos[i + 2] = z * r;
    }
    this.shellGeo.attributes.position.needsUpdate = true;

    this.renderer.render(this.scene, this.camera);

    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const place = (el, v, dx = 0, dy = 0, show = true) => {
      const p = v.clone().project(this.camera);
      el.style.display = show && p.z < 1 ? "" : "none";
      el.style.left = `${(p.x * 0.5 + 0.5) * w + dx}px`;
      el.style.top = `${(-p.y * 0.5 + 0.5) * h + dy}px`;
    };
    const step = opts.realSpin ? 100 : 1000;
    const kmTxt = `${Math.round(s.moonKm / step) * step}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const set = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };
    set(this.labels.moon, this.small ? "<b>Moon</b>" : `<b>Moon</b> ${kmTxt} km`);
    set(this.labels.sun, this.small ? "<b>Sun</b>" : `<b>Sun</b> ${(s.sunAU * 149.6).toFixed(opts.realSpin ? 1 : 0)} million km`);
    place(this.labels.moon, moon, 0, -26);
    place(this.labels.sun, sun, 0, -38);
    const sfWorld = this.sf.getWorldPosition(new THREE.Vector3());
    const facing = sfWorld.clone().normalize().dot(this.camera.position.clone().normalize()) > 0.1;
    place(this.labels.sf, sfWorld, 0, -12, facing && !this.small && !!opts.realSpin);
    place(this.labels.mean, dir(205, MOON_R), 0, 14, !this.small);
    // Hide the closest/farthest labels when the Moon itself is sitting on them.
    place(this.labels.peri, near, 0, 16, !this.small && near.distanceTo(moon) > 0.9);
    place(this.labels.apo, far, 0, 16, !this.small && far.distanceTo(moon) > 0.9);
  }
}
