const VERTEX_SHADER = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec3 aColor;
uniform mat4 uViewProjection;
varying vec3 vNormal;
varying vec3 vColor;
varying float vHeight;
void main() {
  gl_Position = uViewProjection * vec4(aPosition, 1.0);
  vNormal = aNormal;
  vColor = aColor;
  vHeight = aPosition.z;
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vColor;
varying float vHeight;
void main() {
  vec3 n = normalize(vNormal);
  vec3 lightDirection = normalize(vec3(-0.45, -0.62, 1.0));
  float diffuse = max(dot(n, lightDirection), 0.0);
  float rim = pow(1.0 - max(dot(n, normalize(vec3(0.0, -0.55, 0.84))), 0.0), 2.0) * 0.09;
  float ambient = 0.40 + clamp(vHeight, 0.0, 1.0) * 0.045;
  vec3 color = vColor * (ambient + diffuse * 0.57 + rim);
  gl_FragColor = vec4(color, 1.0);
}
`;

const radians = (degrees) => degrees * Math.PI / 180;
const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Unable to render the 3D board: ${message}`);
  }
  return shader;
}

function createProgram(gl) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Unable to initialize the 3D board: ${message}`);
  }
  return program;
}

function colorFromHex(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

function addTriangle(mesh, first, second, third, color, suppliedNormal = null) {
  const ab = [second[0] - first[0], second[1] - first[1], second[2] - first[2]];
  const ac = [third[0] - first[0], third[1] - first[1], third[2] - first[2]];
  const normal = suppliedNormal ?? [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0],
  ];
  const length = Math.hypot(...normal) || 1;
  const normalized = normal.map((component) => component / length);
  for (const point of [first, second, third]) {
    mesh.positions.push(...point);
    mesh.normals.push(...normalized);
    mesh.colors.push(...color);
  }
}

function addQuad(mesh, points, color, normal) {
  addTriangle(mesh, points[0], points[1], points[2], color, normal);
  addTriangle(mesh, points[0], points[2], points[3], color, normal);
}

function addCube(mesh, center, size, color) {
  const [x, y, z] = center;
  const [width, depth, height] = size;
  const x0 = x - width / 2;
  const x1 = x + width / 2;
  const y0 = y - depth / 2;
  const y1 = y + depth / 2;
  const z0 = z - height / 2;
  const z1 = z + height / 2;
  addQuad(mesh, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], color, [0, 0, 1]);
  addQuad(mesh, [[x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0]], color, [0, 0, -1]);
  addQuad(mesh, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], color, [0, -1, 0]);
  addQuad(mesh, [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], color, [0, 1, 0]);
  addQuad(mesh, [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], color, [-1, 0, 0]);
  addQuad(mesh, [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], color, [1, 0, 0]);
}

function addLathe(mesh, x, y, base, profile, color, segments = 20) {
  for (let ring = 0; ring < profile.length - 1; ring += 1) {
    const [radiusA, heightA] = profile[ring];
    const [radiusB, heightB] = profile[ring + 1];
    for (let segment = 0; segment < segments; segment += 1) {
      const angleA = segment / segments * Math.PI * 2;
      const angleB = (segment + 1) / segments * Math.PI * 2;
      const first = [x + Math.cos(angleA) * radiusA, y + Math.sin(angleA) * radiusA, base + heightA];
      const second = [x + Math.cos(angleB) * radiusA, y + Math.sin(angleB) * radiusA, base + heightA];
      const third = [x + Math.cos(angleB) * radiusB, y + Math.sin(angleB) * radiusB, base + heightB];
      const fourth = [x + Math.cos(angleA) * radiusB, y + Math.sin(angleA) * radiusB, base + heightB];
      addTriangle(mesh, first, second, third, color);
      addTriangle(mesh, first, third, fourth, color);
    }
  }
}

function addSphere(mesh, center, radii, color, segments = 14, rings = 10) {
  const [x, y, z] = center;
  for (let ring = 0; ring < rings; ring += 1) {
    const phiA = ring / rings * Math.PI;
    const phiB = (ring + 1) / rings * Math.PI;
    for (let segment = 0; segment < segments; segment += 1) {
      const thetaA = segment / segments * Math.PI * 2;
      const thetaB = (segment + 1) / segments * Math.PI * 2;
      const point = (phi, theta) => [
        x + radii[0] * Math.sin(phi) * Math.cos(theta),
        y + radii[1] * Math.sin(phi) * Math.sin(theta),
        z + radii[2] * Math.cos(phi),
      ];
      const first = point(phiA, thetaA);
      const second = point(phiB, thetaA);
      const third = point(phiB, thetaB);
      const fourth = point(phiA, thetaB);
      addTriangle(mesh, first, second, third, color);
      addTriangle(mesh, first, third, fourth, color);
    }
  }
}

function pieceColors(color) {
  return color === "white"
    ? { body: colorFromHex("#e8ddc8"), light: colorFromHex("#fff5dd"), trim: colorFromHex("#bd9c5e") }
    : { body: colorFromHex("#302c38"), light: colorFromHex("#56505f"), trim: colorFromHex("#b5a0fa") };
}

function addPiece(mesh, piece, square) {
  const x = square % 8 - 3.5;
  const y = 3.5 - Math.floor(square / 8);
  const { body, light, trim } = pieceColors(piece.color);
  const base = 0.085;
  const pedestal = [[0, 0], [0.34, 0], [0.40, 0.035], [0.39, 0.09], [0.31, 0.125], [0.27, 0.17], [0.22, 0.19], [0.20, 0.24]];
  addLathe(mesh, x, y, base, pedestal, body);
  addLathe(mesh, x, y, base + 0.16, [[0.22, 0], [0.25, 0.025], [0.23, 0.07], [0.15, 0.095], [0.13, 0.13]], trim);

  if (piece.type === "pawn") {
    addLathe(mesh, x, y, base + 0.27, [[0.13, 0], [0.105, 0.10], [0.16, 0.20], [0.21, 0.24], [0.18, 0.29], [0.11, 0.34], [0.10, 0.39]], body);
    addSphere(mesh, [x, y, base + 0.74], [0.16, 0.16, 0.16], light);
  } else if (piece.type === "rook") {
    addLathe(mesh, x, y, base + 0.27, [[0.15, 0], [0.20, 0.08], [0.20, 0.16], [0.19, 0.22], [0.22, 0.24], [0.22, 0.36], [0.31, 0.40], [0.31, 0.47], [0.25, 0.49]], body);
    addLathe(mesh, x, y, base + 0.74, [[0.25, 0], [0.27, 0.045], [0.23, 0.09]], trim);
    for (let index = 0; index < 6; index += 1) {
      const angle = index * Math.PI / 3;
      addCube(mesh, [x + Math.cos(angle) * 0.2, y + Math.sin(angle) * 0.2, base + 0.91], [0.12, 0.105, 0.14], body);
    }
  } else if (piece.type === "knight") {
    addLathe(mesh, x, y, base + 0.27, [[0.15, 0], [0.21, 0.10], [0.18, 0.20], [0.11, 0.29], [0.12, 0.36]], body);
    addSphere(mesh, [x - 0.02, y, base + 0.55], [0.23, 0.15, 0.21], light);
    addSphere(mesh, [x + 0.08, y, base + 0.76], [0.18, 0.135, 0.22], body);
    addSphere(mesh, [x + 0.24, y - 0.015, base + 0.72], [0.19, 0.10, 0.10], light);
    addSphere(mesh, [x + 0.30, y - 0.02, base + 0.735], [0.035, 0.04, 0.035], trim, 8, 6);
    addTriangle(mesh, [x - 0.03, y, base + 0.91], [x - 0.16, y, base + 1.09], [x + 0.04, y, base + 0.93], body);
    addSphere(mesh, [x + 0.15, y - 0.119, base + 0.79], [0.025, 0.02, 0.025], trim, 8, 6);
  } else if (piece.type === "bishop") {
    addLathe(mesh, x, y, base + 0.27, [[0.16, 0], [0.21, 0.10], [0.17, 0.20], [0.12, 0.29], [0.17, 0.41], [0.20, 0.49], [0.16, 0.56], [0.09, 0.65], [0.015, 0.80]], body);
    addSphere(mesh, [x, y, base + 1.09], [0.035, 0.035, 0.045], trim, 8, 6);
    addLathe(mesh, x, y, base + 0.73, [[0.17, 0], [0.19, 0.025], [0.16, 0.065]], trim);
  } else if (piece.type === "queen") {
    addLathe(mesh, x, y, base + 0.27, [[0.16, 0], [0.21, 0.11], [0.17, 0.22], [0.12, 0.33], [0.16, 0.47], [0.21, 0.57], [0.20, 0.65], [0.12, 0.69], [0.10, 0.74]], body);
    addLathe(mesh, x, y, base + 1.0, [[0.10, 0], [0.23, 0.035], [0.19, 0.09]], trim);
    for (let index = 0; index < 7; index += 1) {
      const angle = index * Math.PI * 2 / 7;
      const cx = x + Math.cos(angle) * 0.19;
      const cy = y + Math.sin(angle) * 0.19;
      addLathe(mesh, cx, cy, base + 1.09, [[0, 0], [0.04, 0.09], [0.008, 0.14]], body, 10);
      addSphere(mesh, [cx, cy, base + 1.08], [0.045, 0.045, 0.045], light, 8, 6);
    }
  } else {
    addLathe(mesh, x, y, base + 0.27, [[0.16, 0], [0.21, 0.11], [0.17, 0.22], [0.13, 0.36], [0.18, 0.49], [0.21, 0.61], [0.17, 0.70], [0.10, 0.73]], body);
    addLathe(mesh, x, y, base + 1.0, [[0.10, 0], [0.23, 0.035], [0.20, 0.09]], trim);
    addCube(mesh, [x, y, base + 1.21], [0.085, 0.085, 0.30], light);
    addCube(mesh, [x, y, base + 1.24], [0.27, 0.075, 0.075], light);
  }
}

function makeScene(game, selectedSquare) {
  const mesh = { positions: [], normals: [], colors: [] };
  const edge = colorFromHex("#242127");
  addCube(mesh, [0, 0, -0.18], [8.36, 8.36, 0.34], edge);
  addCube(mesh, [0, 0, -0.32], [8.52, 8.52, 0.10], colorFromHex("#a28a62"));

  const targets = selectedSquare === null ? [] : game.legalMoves(selectedSquare);
  for (let square = 0; square < 64; square += 1) {
    const row = Math.floor(square / 8);
    const col = square % 8;
    const x = col - 3.5;
    const y = 3.5 - row;
    const isLight = (row + col) % 2 === 0;
    let tile = isLight ? colorFromHex("#ddcfb3") : colorFromHex("#716b79");
    if (game.lastMove && (game.lastMove.from === square || game.lastMove.to === square)) {
      tile = isLight ? colorFromHex("#cedb83") : colorFromHex("#8e9f58");
    }
    if (selectedSquare === square) tile = colorFromHex("#b6cb6c");
    addCube(mesh, [x, y, 0.035], [0.986, 0.986, 0.11], tile);

    if (targets.some((move) => move.to === square)) {
      if (game.pieceAt(square)) {
        addLathe(mesh, x, y, 0.096, [[0.39, 0], [0.42, 0.018], [0.39, 0.035]], colorFromHex("#e9845c"), 28);
      } else {
        addLathe(mesh, x, y, 0.097, [[0, 0], [0.14, 0.018]], colorFromHex("#423c36"), 18);
      }
    }
  }

  game.board.forEach((piece, square) => {
    if (piece) addPiece(mesh, piece, square);
  });
  return mesh;
}

function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  const range = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (near + far) * range, -1,
    0, 0, near * far * 2 * range, 0,
  ]);
}

function lookAt(eye, center) {
  const normalize = (vector) => {
    const magnitude = Math.hypot(...vector) || 1;
    return vector.map((component) => component / magnitude);
  };
  const subtract = (a, b) => a.map((component, index) => component - b[index]);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const z = normalize(subtract(eye, center));
  const x = normalize(cross([0, 0, 1], z));
  const y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -x[0] * eye[0] - x[1] * eye[1] - x[2] * eye[2],
    -y[0] * eye[0] - y[1] * eye[1] - y[2] * eye[2],
    -z[0] * eye[0] - z[1] * eye[1] - z[2] * eye[2],
    1,
  ]);
}

function multiplyMatrices(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[column * 4 + row] =
        a[row] * b[column * 4] +
        a[4 + row] * b[column * 4 + 1] +
        a[8 + row] * b[column * 4 + 2] +
        a[12 + row] * b[column * 4 + 3];
    }
  }
  return out;
}

function invertMatrix(matrix) {
  const out = new Float32Array(16);
  const a00 = matrix[0]; const a01 = matrix[1]; const a02 = matrix[2]; const a03 = matrix[3];
  const a10 = matrix[4]; const a11 = matrix[5]; const a12 = matrix[6]; const a13 = matrix[7];
  const a20 = matrix[8]; const a21 = matrix[9]; const a22 = matrix[10]; const a23 = matrix[11];
  const a30 = matrix[12]; const a31 = matrix[13]; const a32 = matrix[14]; const a33 = matrix[15];
  const b00 = a00 * a11 - a01 * a10; const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10; const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11; const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30; const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30; const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31; const b11 = a22 * a33 - a23 * a32;
  let determinant = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!determinant) return null;
  determinant = 1 / determinant;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * determinant;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * determinant;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * determinant;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * determinant;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * determinant;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * determinant;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * determinant;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * determinant;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * determinant;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * determinant;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * determinant;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * determinant;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * determinant;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * determinant;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * determinant;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * determinant;
  return out;
}

function transformPoint(matrix, x, y, z) {
  const px = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
  const py = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
  const pz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
  const pw = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
  return [px / pw, py / pw, pz / pw];
}

export class Board3D {
  constructor(canvas, onSquareClick) {
    this.canvas = canvas;
    this.onSquareClick = onSquareClick;
    this.enabled = false;
    this.yaw = 0;
    this.orientationOffset = 0;
    this.elevation = radians(53);
    this.distance = 12.2;
    this.lastGame = null;
    this.lastSelection = null;
    this.pointer = null;
    this.dragged = false;
    this.keyboardSquare = 60;
    this.gl = canvas.getContext("webgl", { alpha: false, antialias: true, powerPreference: "high-performance" });
    if (!this.gl) throw new Error("WebGL is not available in this browser.");
    this.program = createProgram(this.gl);
    this.positionBuffer = this.gl.createBuffer();
    this.normalBuffer = this.gl.createBuffer();
    this.colorBuffer = this.gl.createBuffer();
    this.viewProjectionLocation = this.gl.getUniformLocation(this.program, "uViewProjection");
    this.attributes = {
      position: this.gl.getAttribLocation(this.program, "aPosition"),
      normal: this.gl.getAttribLocation(this.program, "aNormal"),
      color: this.gl.getAttribLocation(this.program, "aColor"),
    };
    this.gl.enable(this.gl.DEPTH_TEST);
    this.gl.enable(this.gl.CULL_FACE);
    this.resizeObserver = new ResizeObserver(() => this.draw());
    this.resizeObserver.observe(canvas);
    this.attachControls();
  }

  attachControls() {
    this.canvas.addEventListener("pointerdown", (event) => {
      if (!this.enabled || event.button !== 0) return;
      this.pointer = { x: event.clientX, y: event.clientY, yaw: this.yaw, elevation: this.elevation, moved: false };
      this.dragged = false;
      this.canvas.setPointerCapture(event.pointerId);
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!this.pointer || !this.enabled) return;
      const dx = event.clientX - this.pointer.x;
      const dy = event.clientY - this.pointer.y;
      if (Math.hypot(dx, dy) > 5) this.pointer.moved = true;
      if (!this.pointer.moved) return;
      this.yaw = this.pointer.yaw + dx * 0.008;
      this.elevation = clamp(this.pointer.elevation - dy * 0.006, radians(23), radians(76));
      this.draw();
    });
    this.canvas.addEventListener("pointerup", (event) => {
      if (!this.pointer) return;
      const moved = this.pointer.moved;
      this.pointer = null;
      if (!moved && this.enabled) {
        const square = this.squareAt(event.clientX, event.clientY);
        if (square !== null) this.onSquareClick(square);
      } else {
        this.dragged = true;
        window.setTimeout(() => { this.dragged = false; }, 0);
      }
    });
    this.canvas.addEventListener("pointercancel", () => { this.pointer = null; });
    this.canvas.addEventListener("contextmenu", (event) => event.preventDefault());
    this.canvas.addEventListener("wheel", (event) => {
      if (!this.enabled) return;
      event.preventDefault();
      this.distance = clamp(this.distance + event.deltaY * 0.012, 9.5, 18);
      this.draw();
    }, { passive: false });
    this.canvas.addEventListener("keydown", (event) => {
      const offsets = { ArrowUp: -8, ArrowDown: 8, ArrowLeft: -1, ArrowRight: 1 };
      if (offsets[event.key] !== undefined) {
        event.preventDefault();
        const next = this.keyboardSquare + offsets[event.key];
        if (next >= 0 && next < 64 &&
            !(event.key === "ArrowLeft" && this.keyboardSquare % 8 === 0) &&
            !(event.key === "ArrowRight" && this.keyboardSquare % 8 === 7)) {
          this.keyboardSquare = next;
          this.onSquareClick(next);
        }
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.onSquareClick(this.keyboardSquare);
      }
    });
    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.canvas.dataset.error = "Graphics context lost. Switch to 2D and back to retry.";
    });
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    this.canvas.classList.toggle("is-visible", enabled);
    this.canvas.setAttribute("aria-hidden", String(!enabled));
    if (enabled) {
      this.canvas.removeAttribute("inert");
      this.canvas.tabIndex = 0;
      this.canvas.focus({ preventScroll: true });
      this.draw();
    } else {
      this.canvas.setAttribute("inert", "");
      this.canvas.tabIndex = -1;
    }
  }

  setOrientation(color) {
    this.orientationOffset = color === "black" ? Math.PI : 0;
    this.draw();
  }

  render(game, selectedSquare) {
    this.lastGame = game;
    this.lastSelection = selectedSquare;
    if (this.enabled) this.draw();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(bounds.width * ratio);
    const height = Math.round(bounds.height * ratio);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.gl.viewport(0, 0, width, height);
    return { width, height };
  }

  matrices(width, height) {
    const target = [0, 0, 0.25];
    const distance = this.distance;
    const horizontal = distance * Math.cos(this.elevation);
    const yaw = this.yaw + this.orientationOffset;
    const eye = [
      Math.sin(yaw) * horizontal,
      -Math.cos(yaw) * horizontal,
      target[2] + distance * Math.sin(this.elevation),
    ];
    const projection = perspective(radians(39), width / height, 0.1, 60);
    const view = lookAt(eye, target);
    const viewProjection = multiplyMatrices(projection, view);
    return { viewProjection, inverse: invertMatrix(viewProjection) };
  }

  draw() {
    if (!this.enabled || !this.lastGame || !this.gl) return;
    const size = this.resize();
    if (!size) return;
    const { gl } = this;
    const mesh = makeScene(this.lastGame, this.lastSelection);
    const yawDegrees = ((Math.round((this.yaw + this.orientationOffset) * 180 / Math.PI) % 360) + 360) % 360;
    const elevationDegrees = Math.round(this.elevation * 180 / Math.PI);
    this.canvas.setAttribute(
      "aria-label",
      `3D chess board rotated ${yawDegrees} degrees, viewed from ${elevationDegrees} degrees above. Drag to rotate, scroll to zoom, or use arrow keys and Enter to move.`,
    );
    gl.clearColor(0.105, 0.10, 0.115, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    const { viewProjection } = this.matrices(size.width, size.height);
    gl.uniformMatrix4fv(this.viewProjectionLocation, false, viewProjection);

    this.bindAttribute(this.positionBuffer, this.attributes.position, mesh.positions);
    this.bindAttribute(this.normalBuffer, this.attributes.normal, mesh.normals);
    this.bindAttribute(this.colorBuffer, this.attributes.color, mesh.colors);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.positions.length / 3);
  }

  bindAttribute(buffer, location, data) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
  }

  squareAt(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const ndcX = (clientX - bounds.left) / bounds.width * 2 - 1;
    const ndcY = 1 - (clientY - bounds.top) / bounds.height * 2;
    const { inverse } = this.matrices(this.canvas.width, this.canvas.height);
    if (!inverse) return null;
    const near = transformPoint(inverse, ndcX, ndcY, -1);
    const far = transformPoint(inverse, ndcX, ndcY, 1);
    const direction = far.map((value, index) => value - near[index]);
    if (Math.abs(direction[2]) < 0.00001) return null;
    const distance = (0.09 - near[2]) / direction[2];
    if (distance < 0) return null;
    const x = near[0] + direction[0] * distance;
    const y = near[1] + direction[1] * distance;
    if (x < -4 || x >= 4 || y < -4 || y >= 4) return null;
    const file = Math.floor(x + 4);
    const row = 7 - Math.floor(y + 4);
    return row * 8 + file;
  }

  dispose() {
    this.resizeObserver.disconnect();
    this.gl.deleteBuffer(this.positionBuffer);
    this.gl.deleteBuffer(this.normalBuffer);
    this.gl.deleteBuffer(this.colorBuffer);
    this.gl.deleteProgram(this.program);
  }
}
