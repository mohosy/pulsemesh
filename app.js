const nodesEl = document.getElementById("nodes");
const rateEl = document.getElementById("rate");
const failureEl = document.getElementById("failure");
const recoveryEl = document.getElementById("recovery");
const pauseBtn = document.getElementById("pause");
const surgeBtn = document.getElementById("surge");
const resetBtn = document.getElementById("reset");
const metricsEl = document.getElementById("metrics");

const meshCanvas = document.getElementById("mesh");
const meshCtx = meshCanvas.getContext("2d");
const timelineCanvas = document.getElementById("timeline");
const timelineCtx = timelineCanvas.getContext("2d");

let running = true;
let simTime = 0;
let surge = 0;
let nodes = [];
let links = [];
let packets = [];

let sent = 0;
let delivered = 0;
let dropped = 0;
let latencySum = 0;
let latencySamples = 0;

let history = [];

function updateLabels() {
  document.getElementById("nodesValue").textContent = nodesEl.value;
  document.getElementById("rateValue").textContent = rateEl.value;
  document.getElementById("failureValue").textContent = `${Number(failureEl.value).toFixed(1)}%`;
  document.getElementById("recoveryValue").textContent = Number(recoveryEl.value).toFixed(2);
}

function resize(canvas, ctx) {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(rect.width * dpr);
  canvas.height = Math.floor(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function resetMesh() {
  const n = Number(nodesEl.value);
  nodes = Array.from({ length: n }, (_, i) => ({
    id: i,
    x: 0.1 + Math.random() * 0.8,
    y: 0.1 + Math.random() * 0.8,
    load: 0
  }));

  links = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const d = dist(nodes[i], nodes[j]);
      if (d < 0.25 || Math.random() < 0.03) {
        links.push({
          a: i,
          b: j,
          up: true,
          stress: 0,
          baseLatency: 4 + d * 90
        });
      }
    }
  }

  packets = [];
  sent = 0;
  delivered = 0;
  dropped = 0;
  latencySum = 0;
  latencySamples = 0;
  history = [];
  simTime = 0;
  surge = 0;
}

function getNeighbors(nodeId) {
  const out = [];
  links.forEach((l, idx) => {
    if (!l.up) return;
    if (l.a === nodeId) out.push({ id: l.b, link: idx });
    else if (l.b === nodeId) out.push({ id: l.a, link: idx });
  });
  return out;
}

function routeStep(from, to, visited = new Set()) {
  if (from === to) return { next: to, linkIdx: -1 };
  visited.add(from);

  const neighbors = getNeighbors(from)
    .filter((n) => !visited.has(n.id))
    .sort((x, y) => {
      const dx = dist(nodes[x.id], nodes[to]) + links[x.link].stress * 0.06;
      const dy = dist(nodes[y.id], nodes[to]) + links[y.link].stress * 0.06;
      return dx - dy;
    });

  if (!neighbors.length) return null;
  return { next: neighbors[0].id, linkIdx: neighbors[0].link };
}

function spawnPackets(dt) {
  const rate = Number(rateEl.value) * (1 + surge * 0.8);
  const count = Math.floor(rate * dt);
  for (let i = 0; i < count; i += 1) {
    const src = Math.floor(Math.random() * nodes.length);
    let dst = Math.floor(Math.random() * nodes.length);
    while (dst === src) dst = Math.floor(Math.random() * nodes.length);

    packets.push({
      src,
      dst,
      current: src,
      progress: 0,
      hops: 0,
      age: 0,
      latency: 0,
      route: []
    });
    sent += 1;
  }

  surge *= 0.96;
}

function updateLinks(dt) {
  const fail = Number(failureEl.value) / 100;
  const recover = Number(recoveryEl.value);

  links.forEach((l) => {
    l.stress *= 0.92;
    if (l.up && Math.random() < fail * dt) {
      l.up = false;
    } else if (!l.up && Math.random() < recover * dt * 0.7) {
      l.up = true;
      l.stress = 0;
    }
  });
}

function tickPackets(dt) {
  const alive = [];

  packets.forEach((p) => {
    p.age += dt;

    if (p.hops > nodes.length + 8 || p.age > 3.5) {
      dropped += 1;
      return;
    }

    if (p.progress <= 0) {
      const step = routeStep(p.current, p.dst);
      if (!step) {
        dropped += 1;
        return;
      }

      p.next = step.next;
      p.linkIdx = step.linkIdx;
      p.progress = 1;
      p.hops += 1;
      if (p.linkIdx >= 0) {
        const l = links[p.linkIdx];
        p.travelTime = (l.baseLatency + l.stress * 0.4) / 1000;
      } else {
        p.travelTime = 0.001;
      }
    }

    p.progress -= dt / Math.max(0.001, p.travelTime);
    p.latency += dt;

    if (p.progress <= 0) {
      if (p.linkIdx >= 0) {
        links[p.linkIdx].stress += 1;
      }
      p.current = p.next;
      if (p.current === p.dst) {
        delivered += 1;
        latencySum += p.latency;
        latencySamples += 1;
        return;
      }
    }

    alive.push(p);
  });

  packets = alive;
}

function drawMesh() {
  resize(meshCanvas, meshCtx);
  const w = meshCanvas.clientWidth;
  const h = meshCanvas.clientHeight;

  meshCtx.fillStyle = "#08111b";
  meshCtx.fillRect(0, 0, w, h);

  links.forEach((l) => {
    const a = nodes[l.a];
    const b = nodes[l.b];
    const stress = Math.min(1, l.stress / 14);
    meshCtx.strokeStyle = l.up
      ? `rgba(${Math.floor(255 * stress)}, ${Math.floor(220 * (1 - stress))}, 180, 0.75)`
      : "rgba(90,100,120,0.35)";
    meshCtx.lineWidth = l.up ? 1.5 + stress * 1.5 : 1;
    meshCtx.beginPath();
    meshCtx.moveTo(a.x * w, a.y * h);
    meshCtx.lineTo(b.x * w, b.y * h);
    meshCtx.stroke();
  });

  packets.forEach((p) => {
    if (p.linkIdx == null || p.linkIdx < 0) return;
    const l = links[p.linkIdx];
    const a = nodes[l.a === p.current ? l.a : l.b];
    const b = nodes[l.a === p.current ? l.b : l.a];
    const t = 1 - Math.max(0, p.progress);
    const x = (a.x + (b.x - a.x) * t) * w;
    const y = (a.y + (b.y - a.y) * t) * h;

    meshCtx.fillStyle = "#ffd27a";
    meshCtx.beginPath();
    meshCtx.arc(x, y, 2.2, 0, Math.PI * 2);
    meshCtx.fill();
  });

  nodes.forEach((n) => {
    const x = n.x * w;
    const y = n.y * h;
    meshCtx.fillStyle = "#84f0c6";
    meshCtx.beginPath();
    meshCtx.arc(x, y, 5, 0, Math.PI * 2);
    meshCtx.fill();
  });
}

function drawTimeline() {
  resize(timelineCanvas, timelineCtx);
  const w = timelineCanvas.clientWidth;
  const h = timelineCanvas.clientHeight;
  const pad = { t: 18, r: 16, b: 24, l: 44 };

  timelineCtx.fillStyle = "#09121b";
  timelineCtx.fillRect(0, 0, w, h);

  if (!history.length) return;

  function x(i) {
    return pad.l + (i / Math.max(1, history.length - 1)) * (w - pad.l - pad.r);
  }

  function yDel(v) {
    return h - pad.b - Math.min(1, v / 400) * (h - pad.t - pad.b);
  }

  function yDrop(v) {
    return h - pad.b - Math.min(1, v / 120) * (h - pad.t - pad.b);
  }

  timelineCtx.strokeStyle = "#1f3751";
  for (let i = 0; i <= 4; i += 1) {
    const yy = pad.t + (i / 4) * (h - pad.t - pad.b);
    timelineCtx.beginPath();
    timelineCtx.moveTo(pad.l, yy);
    timelineCtx.lineTo(w - pad.r, yy);
    timelineCtx.stroke();
  }

  timelineCtx.beginPath();
  history.forEach((v, i) => {
    if (i === 0) timelineCtx.moveTo(x(i), yDel(v.deliveredRate));
    else timelineCtx.lineTo(x(i), yDel(v.deliveredRate));
  });
  timelineCtx.strokeStyle = "#84f0c6";
  timelineCtx.lineWidth = 2;
  timelineCtx.stroke();

  timelineCtx.beginPath();
  history.forEach((v, i) => {
    if (i === 0) timelineCtx.moveTo(x(i), yDrop(v.dropRate));
    else timelineCtx.lineTo(x(i), yDrop(v.dropRate));
  });
  timelineCtx.strokeStyle = "#ffae7a";
  timelineCtx.lineWidth = 1.8;
  timelineCtx.stroke();

  timelineCtx.fillStyle = "#d6e5f8";
  timelineCtx.font = "11px Outfit, sans-serif";
  timelineCtx.fillText("Delivery rate (green) / Drop rate (orange)", 8, 14);
}

function updateMetrics(dt) {
  const uptime = links.length
    ? (links.filter((l) => l.up).length / links.length) * 100
    : 100;
  const avgLatency = latencySamples ? (latencySum / latencySamples) * 1000 : 0;

  const deliveredRate = dt > 0 ? delivered / Math.max(simTime, 1e-6) : 0;
  const dropRate = dt > 0 ? dropped / Math.max(simTime, 1e-6) : 0;

  history.push({ deliveredRate, dropRate });
  if (history.length > 240) history.shift();

  metricsEl.innerHTML = [
    `<strong>Sent:</strong> ${sent} | <strong>Delivered:</strong> ${delivered} | <strong>Dropped:</strong> ${dropped}`,
    `<strong>Link Uptime:</strong> ${uptime.toFixed(1)}%`,
    `<strong>Avg End-to-End Latency:</strong> ${avgLatency.toFixed(2)} ms`,
    `<strong>Active Packets:</strong> ${packets.length}`,
    `<strong>Sim Time:</strong> ${simTime.toFixed(1)} s`
  ].join("<br>");
}

let last = performance.now();
function frame(ts) {
  const dt = Math.min(0.05, (ts - last) / 1000);
  last = ts;

  if (running) {
    simTime += dt;
    updateLinks(dt);
    spawnPackets(dt);
    tickPackets(dt);
  }

  drawMesh();
  drawTimeline();
  updateMetrics(dt);

  requestAnimationFrame(frame);
}

[nodesEl, rateEl, failureEl, recoveryEl].forEach((el) => {
  el.addEventListener("input", updateLabels);
});

nodesEl.addEventListener("change", resetMesh);
pauseBtn.addEventListener("click", () => {
  running = !running;
  pauseBtn.textContent = running ? "Pause" : "Resume";
});

surgeBtn.addEventListener("click", () => {
  surge += 2.2;
});

resetBtn.addEventListener("click", resetMesh);
window.addEventListener("resize", () => {
  resetMesh();
});

updateLabels();
resetMesh();
requestAnimationFrame((ts) => {
  last = ts;
  requestAnimationFrame(frame);
});
