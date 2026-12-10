import * as THREE from 'three';

/**
 * Realistic aerodynamic & ecological flight engine for a dragonfly (Anisoptera)
 * performing low-altitude water skimming, burst-and-glide locomotion, hover-scanning,
 * and tail-dipping ("蜻蜓点水") over a live undulating water surface.
 */

export type FlightMode =
  | 'waiting'
  | 'entry_swoop'
  | 'low_skim_right'
  | 'hover_scan'
  | 'low_skim_left'
  | 'return_arc'
  | 'hover_perch'
  | 'patrol_skim';

export type WingTelemetry = {
  /** Wingbeat angular speed (rad/s) for shader uWingPhase */
  flapFreq: number;
  /** Wingbeat amplitude (rad) — drops sharply during gliding */
  flapAmp: number;
  /** Forewing-to-hindwing phase offset (rad): counter-phase in hover, in-phase in burst */
  hindPhaseLag: number;
  /** Upward dihedral angle offset (rad) when wings lock into a glide */
  dihedral: number;
  /** High-frequency 78Hz wing flutter amplitude */
  wingVib: number;
  /** Ghost motion-blur trail opacity scale (0 when gliding, 1 at full beat) */
  ghostScale: number;
};

export type FlightFrameOutput = {
  /** Screen position in viewport pixels */
  x: number;
  y: number;
  /** 3D depth offset in world units (+ toward camera, - away) */
  z: number;
  /** Screen velocity in px/s */
  vx: number;
  vy: number;
  /** Final 3D orientation quaternion in Three.js world space */
  quaternion: THREE.Quaternion;
  /** Aerodynamic wing parameters */
  wing: WingTelemetry;
  /** 0..1 wing downwash force reaching the water surface below */
  downwash: number;
  /** True on the exact moment the tail kisses the water surface ("蜻蜓点水") */
  tailDipEvent: boolean;
  /** Current ecological flight mode */
  mode: FlightMode;
  /** Whether the dragonfly is visible */
  visible: boolean;
};

export type FlightStepInput = {
  dt: number;
  elapsed: number;
  viewportW: number;
  viewportH: number;
  restX: number;
  restY: number;
  mouseNormX: number;
  mouseNormY: number;
  reducedMotion: boolean;
  waterFillRatio: number;
  waterPeakReached: boolean;
  getWaterSurfaceY: (screenX: number) => number;
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Reusable scratch vectors/matrices to avoid per-frame GC allocations
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _upHint = new THREE.Vector3(0, 0.58, 0.814).normalize();
const _mat = new THREE.Matrix4();
const _flightQuat = new THREE.Quaternion();
const _pitchQuat = new THREE.Quaternion();
const _rollQuat = new THREE.Quaternion();
const _restQuat = new THREE.Quaternion();
const _restEuler = new THREE.Euler();
const _localX = new THREE.Vector3(1, 0, 0);
const _localZ = new THREE.Vector3(0, 0, 1);

export class DragonflyFlightEngine {
  // Spatial kinematics (screen px for x,y; world units for z)
  private x = -120;
  private y = 120;
  private z = 0;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private ax = 0;
  private ay = 0;

  // Smoothed physical attitude states
  private headingX = 1;
  private headingY = 0;
  private headingZ = 0;
  private bankAngle = 0;
  private bankVel = 0;
  private pitchAngle = 0;
  private pitchVel = 0;
  private curQuat = new THREE.Quaternion();

  // Ecological state machine
  private mode: FlightMode = 'waiting';
  private modeTime = 0;
  private modeDuration = 0;

  // Burst-and-glide oscillator (real Odonata alternate active strokes with brief glides)
  private glideFactor = 0; // 0 = active flapping, 1 = full dihedral glide
  private glideTimer = 0;
  private inGlideWindow = false;

  // Tail-dip ("蜻蜓点水") sub-behavior
  private dipPhase = 0; // > 0 when actively dipping tail toward surface
  private dipTriggeredInMode = false;
  private dipXTarget = 0;
  private dipFiredThisDip = false;

  // Periodic low-altitude patrol sortie over the resting 10% water pool
  private nextPatrolCooldown = 5.5;
  private patrolStage: 'outbound' | 'hover' | 'inbound' = 'outbound';
  private patrolTargetX = 0;
  private patrolStageTime = 0;
  private patrolWillDip = true;

  // Subtle territorial hover micro-dart offset (dragonflies make crisp small adjustments)
  private perchOffsetX = 0;
  private perchOffsetY = 0;
  private perchTargetOffsetX = 0;
  private perchTargetOffsetY = 0;
  private nextMicroShift = 2.6;

  // Smoothed wing telemetry
  private curFlapFreq = 20.0;
  private curFlapAmp = 0.175;
  private curHindLag = 0.95;
  private curDihedral = 0.0;
  private curWingVib = 0.0042;
  private curGhostScale = 1.0;

  private initialized = false;

  constructor(reducedMotion: boolean) {
    _restEuler.set(0.56, 0.68, -0.18, 'XYZ');
    this.curQuat.setFromEuler(_restEuler);
    if (reducedMotion) {
      this.mode = 'hover_perch';
    }
  }

  public step(input: FlightStepInput): FlightFrameOutput {
    const {
      dt,
      elapsed,
      viewportW: W,
      viewportH: H,
      restX,
      restY,
      mouseNormX,
      mouseNormY,
      reducedMotion,
      waterFillRatio,
      waterPeakReached,
      getWaterSurfaceY,
    } = input;

    if (!this.initialized) {
      this.initialized = true;
      if (reducedMotion) {
        this.x = restX;
        this.y = restY;
        this.z = 0;
      } else {
        this.x = -W * 0.07;
        this.y = H * 0.14;
        this.z = 0.25;
      }
    }

    // Reduced motion: calm resting pose
    if (reducedMotion) {
      _restEuler.set(0.56 - mouseNormY * 0.08, 0.68 + mouseNormX * 0.12, -0.18, 'XYZ');
      this.curQuat.setFromEuler(_restEuler);
      return {
        x: restX,
        y: restY,
        z: 0,
        vx: 0,
        vy: 0,
        quaternion: this.curQuat,
        wing: {
          flapFreq: 0,
          flapAmp: 0,
          hindPhaseLag: 0.55,
          dihedral: 0,
          wingVib: 0,
          ghostScale: 0,
        },
        downwash: 0,
        tailDipEvent: false,
        mode: 'hover_perch',
        visible: true,
      };
    }

    // 1. Waiting trigger: enter when water fills to ~87% or fallback after 2.4s
    if (this.mode === 'waiting') {
      if (waterPeakReached || waterFillRatio >= 0.87 || elapsed > 2.4) {
        this.enterMode('entry_swoop', 1.35);
        this.x = -W * 0.07;
        this.y = H * 0.14;
        this.z = 0.25;
        this.vx = W * 0.34;
        this.vy = H * 0.12;
        this.vz = 0.15;
        this.headingX = 0.94;
        this.headingY = 0.34;
        this.headingZ = 0;
      } else {
        return {
          x: this.x,
          y: this.y,
          z: this.z,
          vx: 0,
          vy: 0,
          quaternion: this.curQuat,
          wing: {
            flapFreq: 20,
            flapAmp: 0.17,
            hindPhaseLag: 0.9,
            dihedral: 0,
            wingVib: 0.004,
            ghostScale: 1,
          },
          downwash: 0,
          tailDipEvent: false,
          mode: 'waiting',
          visible: false,
        };
      }
    }

    this.modeTime += dt;
    const surfYHere = getWaterSurfaceY(clamp(this.x, 0, W));
    let tailDipEvent = false;

    // 2. Ecological State Machine -> determines target position, desired cruising speed,
    //    glide allowance, and tail-dip triggers
    let targetX = restX;
    let targetY = restY;
    let targetZ = 0;
    let kp = 6.5; // steering stiffness
    let kd = 3.2; // velocity damping
    let maxAccel = 1650; // px/s^2 max aerodynamic thrust
    let allowGlide = false;
    let hoverIntent = 0; // 0 = forward flight, 1 = station-keeping hover
    let hoverScanYaw = 0;

    if (this.mode === 'entry_swoop') {
      // Swoop in from top-left down toward the high water surface
      const u = clamp(this.modeTime / this.modeDuration, 0, 1);
      const aimX = lerp(W * 0.12, W * 0.38, u);
      const surfAtAim = getWaterSurfaceY(aimX);
      targetX = aimX;
      // Swoop gracefully down to ~48px above the live water surface
      targetY = lerp(H * 0.16, surfAtAim - 48, smoothstep(0.05, 0.92, u));
      targetZ = Math.sin(u * Math.PI) * 0.55;
      kp = 7.2;
      kd = 2.6;
      maxAccel = 1950;
      allowGlide = u > 0.38 && u < 0.82;

      if (this.modeTime >= this.modeDuration || (this.x > W * 0.33 && Math.abs(this.y - (surfYHere - 48)) < 55)) {
        this.enterMode('low_skim_right', 1.45);
        this.dipXTarget = W * 0.56;
        this.dipTriggeredInMode = false;
      }
    } else if (this.mode === 'low_skim_right') {
      // Low-altitude skim across the receding water from center-left to right,
      // with one graceful "蜻蜓点水" (tail-dip) near 0.56W
      const u = clamp(this.modeTime / this.modeDuration, 0, 1);
      targetX = lerp(W * 0.38, W * 0.77, smoothstep(0, 1, u));
      const surfAtAim = getWaterSurfaceY(targetX);
      let skimAlt = 38 + Math.sin(u * Math.PI * 2) * 8;

      if (!this.dipTriggeredInMode && this.x >= this.dipXTarget - 30) {
        this.dipTriggeredInMode = true;
        this.dipPhase = 0.001;
        this.dipFiredThisDip = false;
      }
      if (this.dipPhase > 0) {
        // Brief graceful swoop down so tail kisses water (~10px above crest) then lifts cleanly
        const dipCurve = Math.sin(this.dipPhase * Math.PI);
        skimAlt = lerp(skimAlt, 9, dipCurve);
      }

      targetY = surfAtAim - skimAlt;
      targetZ = 0.38 * Math.sin(u * Math.PI) + 0.12;
      kp = 8.4;
      kd = 3.1;
      maxAccel = 1900;
      allowGlide = this.dipPhase === 0 && u > 0.15 && u < 0.78;

      if (this.modeTime >= this.modeDuration) {
        this.enterMode('hover_scan', 0.78);
      }
    } else if (this.mode === 'hover_scan') {
      // Crisp aerodynamic flare-brake into a tight hover over the right water,
      // scanning subtly left-right before darting back across the pool
      targetX = W * 0.77;
      const surfAtAim = getWaterSurfaceY(targetX);
      targetY = Math.min(surfAtAim - 62, H * 0.76);
      targetZ = 0.18;
      kp = 10.5;
      kd = 5.4;
      maxAccel = 2200;
      hoverIntent = 1.0;
      hoverScanYaw = Math.sin(this.modeTime * 5.2) * 0.22;

      if (this.modeTime >= this.modeDuration) {
        this.enterMode('low_skim_left', 1.65);
        this.dipXTarget = W * 0.44;
        this.dipTriggeredInMode = false;
      }
    } else if (this.mode === 'low_skim_left') {
      // Burst-dart leftward hugging the receding water surface with a second delicate tail-dip
      const u = clamp(this.modeTime / this.modeDuration, 0, 1);
      targetX = lerp(W * 0.76, W * 0.23, smoothstep(0, 1, u));
      const surfAtAim = getWaterSurfaceY(targetX);
      let skimAlt = 34 + Math.cos(u * Math.PI * 2) * 7;

      if (!this.dipTriggeredInMode && this.x <= this.dipXTarget + 30) {
        this.dipTriggeredInMode = true;
        this.dipPhase = 0.001;
        this.dipFiredThisDip = false;
      }
      if (this.dipPhase > 0) {
        const dipCurve = Math.sin(this.dipPhase * Math.PI);
        skimAlt = lerp(skimAlt, 8, dipCurve);
      }

      targetY = surfAtAim - skimAlt;
      targetZ = 0.45 * Math.sin(u * Math.PI);
      kp = 8.2;
      kd = 2.9;
      maxAccel = 2050;
      allowGlide = this.dipPhase === 0 && u > 0.2 && u < 0.8;

      if (this.modeTime >= this.modeDuration) {
        this.enterMode('return_arc', 1.45);
      }
    } else if (this.mode === 'return_arc') {
      // Bank upward slightly and arc back smoothly to the bottom-right resting perch
      const u = clamp(this.modeTime / this.modeDuration, 0, 1);
      const su = smoothstep(0, 1, u);
      targetX = lerp(W * 0.23, restX, su);
      const surfAtAim = getWaterSurfaceY(targetX);
      const arcLift = Math.sin(u * Math.PI) * 58;
      targetY = lerp(surfAtAim - 42, restY, su) - arcLift;
      targetZ = Math.sin(u * Math.PI) * 0.36;
      kp = 7.8;
      kd = lerp(3.0, 5.2, su);
      maxAccel = 1850;
      allowGlide = u > 0.22 && u < 0.65;
      hoverIntent = smoothstep(0.68, 1.0, u);

      if (this.modeTime >= this.modeDuration) {
        this.enterMode('hover_perch', 999);
        this.nextPatrolCooldown = 5.5 + Math.random() * 3.5;
      }
    } else if (this.mode === 'hover_perch') {
      // Living ecological station-keeping hover over the bottom-right resting water
      this.nextMicroShift -= dt;
      if (this.nextMicroShift <= 0) {
        this.nextMicroShift = 2.2 + Math.random() * 2.6;
        // Small crisp territorial repositioning (±22px x, ±14px y)
        this.perchTargetOffsetX = (Math.random() - 0.5) * 40;
        this.perchTargetOffsetY = (Math.random() - 0.5) * 24;
      }
      const mk = 1 - Math.exp(-dt * 2.4);
      this.perchOffsetX += (this.perchTargetOffsetX - this.perchOffsetX) * mk;
      this.perchOffsetY += (this.perchTargetOffsetY - this.perchOffsetY) * mk;

      targetX = restX + this.perchOffsetX + mouseNormX * 16;
      targetY = restY + this.perchOffsetY - mouseNormY * 12;
      targetZ = 0;
      kp = 9.5;
      kd = 5.8;
      maxAccel = 1350;
      hoverIntent = 1.0;

      // Periodically launch an autonomous low-altitude water-skimming sortie over the 10% pool
      this.nextPatrolCooldown -= dt;
      if (this.nextPatrolCooldown <= 0 && waterFillRatio >= 0.06) {
        this.enterMode('patrol_skim', 4.6);
        this.patrolStage = 'outbound';
        this.patrolStageTime = 0;
        this.patrolTargetX = W * (0.22 + Math.random() * 0.36);
        this.patrolWillDip = Math.random() < 0.72;
        this.dipTriggeredInMode = false;
        this.dipXTarget = lerp(restX, this.patrolTargetX, 0.55);
      }
    } else if (this.mode === 'patrol_skim') {
      // Autonomous low-altitude water-skimming sortie over the 10% resting pool
      this.patrolStageTime += dt;
      if (this.patrolStage === 'outbound') {
        const dur = 1.55;
        const u = clamp(this.patrolStageTime / dur, 0, 1);
        targetX = lerp(restX, this.patrolTargetX, smoothstep(0, 1, u));
        const surfAtAim = getWaterSurfaceY(targetX);
        let skimAlt = 32 + Math.sin(u * Math.PI) * 14;

        if (this.patrolWillDip && !this.dipTriggeredInMode && this.x <= this.dipXTarget + 28) {
          this.dipTriggeredInMode = true;
          this.dipPhase = 0.001;
          this.dipFiredThisDip = false;
        }
        if (this.dipPhase > 0) {
          skimAlt = lerp(skimAlt, 9, Math.sin(this.dipPhase * Math.PI));
        }

        targetY = surfAtAim - skimAlt;
        targetZ = Math.sin(u * Math.PI) * 0.32;
        kp = 7.6;
        kd = 2.9;
        maxAccel = 1750;
        allowGlide = this.dipPhase === 0 && u > 0.25 && u < 0.75;

        if (this.patrolStageTime >= dur) {
          this.patrolStage = 'hover';
          this.patrolStageTime = 0;
        }
      } else if (this.patrolStage === 'hover') {
        const dur = 0.65;
        targetX = this.patrolTargetX;
        const surfAtAim = getWaterSurfaceY(targetX);
        targetY = surfAtAim - 50;
        targetZ = 0.14;
        kp = 10.2;
        kd = 5.4;
        maxAccel = 1900;
        hoverIntent = 1.0;
        hoverScanYaw = Math.sin(this.patrolStageTime * 5.8) * 0.2;

        if (this.patrolStageTime >= dur) {
          this.patrolStage = 'inbound';
          this.patrolStageTime = 0;
        }
      } else {
        const dur = 1.55;
        const u = clamp(this.patrolStageTime / dur, 0, 1);
        const su = smoothstep(0, 1, u);
        targetX = lerp(this.patrolTargetX, restX, su);
        const surfAtAim = getWaterSurfaceY(targetX);
        const arcLift = Math.sin(u * Math.PI) * 44;
        targetY = lerp(surfAtAim - 38, restY, su) - arcLift;
        targetZ = Math.sin(u * Math.PI) * 0.28;
        kp = 7.8;
        kd = lerp(3.0, 5.4, su);
        maxAccel = 1750;
        allowGlide = u > 0.22 && u < 0.62;
        hoverIntent = smoothstep(0.68, 1.0, u);

        if (this.patrolStageTime >= dur) {
          this.enterMode('hover_perch', 999);
          this.nextPatrolCooldown = 7.0 + Math.random() * 4.5;
        }
      }
    }

    // 3. Advance tail-dip ("蜻蜓点水") micro-cycle
    if (this.dipPhase > 0) {
      const prevDip = this.dipPhase;
      this.dipPhase += dt / 0.34; // crisp 0.34s dip-and-lift
      if (!this.dipFiredThisDip && prevDip < 0.5 && this.dipPhase >= 0.5) {
        this.dipFiredThisDip = true;
        tailDipEvent = true;
      }
      if (this.dipPhase >= 1) {
        this.dipPhase = 0;
      }
    }

    // 4. Burst-and-glide ecological oscillator
    // Real dragonflies interleave brief 0.28-0.45s wing-locked glides during forward cruise
    const curSpeed = Math.hypot(this.vx, this.vy);
    this.glideTimer -= dt;
    if (allowGlide && curSpeed > 180) {
      if (this.glideTimer <= 0) {
        this.inGlideWindow = !this.inGlideWindow;
        this.glideTimer = this.inGlideWindow
          ? 0.26 + Math.random() * 0.16 // brief effortless glide
          : 0.38 + Math.random() * 0.24; // active power-stroke burst
      }
    } else {
      this.inGlideWindow = false;
      this.glideTimer = Math.min(this.glideTimer, 0.2);
    }
    const targetGlide = this.inGlideWindow ? 1.0 : 0.0;
    this.glideFactor += (targetGlide - this.glideFactor) * (1 - Math.exp(-dt * 11));

    // 5. Physics Integration: Thrust + Aerodynamic Drag + Ground Effect + Micro-Turbulence
    const errX = targetX - this.x;
    const errY = targetY - this.y;
    const errZ = targetZ - this.z;

    // During a glide, horizontal thrust softens slightly so inertia carries the dragonfly cleanly
    const thrustScale = lerp(1.0, 0.58, this.glideFactor);
    let fx = (errX * kp - this.vx * kd) * thrustScale;
    let fy = (errY * kp - this.vy * kd) * thrustScale;
    const fz = errZ * 7.5 - this.vz * 3.8;

    // Clamp max aerodynamic thrust
    const fMag = Math.hypot(fx, fy);
    if (fMag > maxAccel) {
      const s = maxAccel / fMag;
      fx *= s;
      fy *= s;
    }

    // Quadratic aerodynamic air drag (subtle, realistic terminal speed smoothing)
    const dragCoeff = 0.00075;
    fx -= this.vx * curSpeed * dragCoeff;
    fy -= this.vy * curSpeed * dragCoeff;

    // Aerodynamic ground / water-surface effect cushion:
    // Prevents plunging into the water and creates buoyant low-altitude skimming lift
    const altitude = surfYHere - this.y; // positive = above water
    const minSafeAlt = this.dipPhase > 0 ? 7 : 20;
    if (altitude < minSafeAlt + 35 && waterFillRatio > 0.03) {
      const pen = clamp((minSafeAlt + 35 - altitude) / 45, 0, 1.5);
      // Upward cushion force (negative Y is up in screen space)
      fy -= pen * pen * 680;
    }

    // Gentle atmospheric micro-turbulence / breeze eddies
    const turbScale = hoverIntent > 0.5 ? 28 : 42;
    const windX =
      (Math.sin(elapsed * 1.7 + this.y * 0.01) * 0.6 + Math.cos(elapsed * 3.1) * 0.4) *
      turbScale;
    const windY =
      (Math.cos(elapsed * 2.1 + this.x * 0.01) * 0.65 + Math.sin(elapsed * 4.3) * 0.35) *
      turbScale;

    const totalAx = fx + windX;
    const totalAy = fy + windY;

    // Smooth acceleration telemetry for stable attitude banking/pitching
    const aSmooth = 1 - Math.exp(-dt * 9);
    this.ax += (totalAx - this.ax) * aSmooth;
    this.ay += (totalAy - this.ay) * aSmooth;

    // Semi-implicit Euler update
    this.vx += totalAx * dt;
    this.vy += totalAy * dt;
    this.vz += fz * dt;

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.z += this.vz * dt;

    // Hard safety clamp against diving deep under water
    const postSurfY = getWaterSurfaceY(clamp(this.x, 0, W));
    if (waterFillRatio > 0.03 && this.y > postSurfY - 5) {
      this.y = postSurfY - 5;
      if (this.vy > 0) this.vy *= -0.2;
    }

    // 6. Physically Coupled 3D Attitude (Heading + Centripetal Banking + Thrust Pitch + Tail-Dip)
    const speed = Math.hypot(this.vx, this.vy);
    const moveBlend = smoothstep(28, 130, speed) * (1 - hoverIntent * 0.85);

    if (speed > 24) {
      // Three.js world velocity: +X right, +Y up (-vy), +Z toward camera (vz)
      const desiredHx = this.vx / speed;
      const desiredHy = -this.vy / speed;
      const desiredHz = clamp(this.vz * 0.35, -0.35, 0.35);
      const hk = 1 - Math.exp(-dt * 8.5);
      this.headingX += (desiredHx - this.headingX) * hk;
      this.headingY += (desiredHy - this.headingY) * hk;
      this.headingZ += (desiredHz - this.headingZ) * hk;
    }

    // Centripetal lateral acceleration -> coordinated banking roll into turns
    let targetBank = 0;
    let targetPitch = 0;
    if (speed > 35) {
      const ux = this.vx / speed;
      const uy = this.vy / speed;
      // Signed lateral acceleration perpendicular to velocity
      const latAccel = ux * this.ay - uy * this.ax;
      // Signed longitudinal acceleration along velocity (+ = accelerating, - = braking)
      const lonAccel = ux * this.ax + uy * this.ay;

      targetBank = clamp((latAccel / 1200) * 0.58, -0.56, 0.56) * moveBlend;
      // Forward thrust -> subtle nose down; braking -> nose-up aerodynamic flare!
      targetPitch = clamp((-lonAccel / 1500) * 0.28, -0.24, 0.34) * moveBlend;
    }

    // During a "蜻蜓点水" tail-dip, pitch nose slightly up so the crystal tail tip dips gracefully down
    if (this.dipPhase > 0) {
      targetPitch += Math.sin(this.dipPhase * Math.PI) * 0.26;
    }

    // Second-order spring-damper for bank & pitch rotational inertia
    const springK = 42;
    const dampC = 9.5;
    this.bankVel += ((targetBank - this.bankAngle) * springK - this.bankVel * dampC) * dt;
    this.bankAngle += this.bankVel * dt;
    this.pitchVel += ((targetPitch - this.pitchAngle) * springK - this.pitchVel * dampC) * dt;
    this.pitchAngle += this.pitchVel * dt;

    // Build singularity-free 3D flight orientation basis:
    // Model forward is -Z, dorsal up is +Y, right is +X.
    // We keep dorsal tilted toward camera (+Z) via _upHint so wings & crystal tail stay showcased.
    _fwd.set(this.headingX, this.headingY, this.headingZ);
    if (_fwd.lengthSq() < 1e-4) _fwd.set(1, 0, 0);
    _fwd.normalize();

    _right.crossVectors(_fwd, _upHint);
    if (_right.lengthSq() < 1e-4) _right.set(1, 0, 0);
    _right.normalize();
    _up.crossVectors(_right, _fwd).normalize();

    // Basis matrix columns: X = _right, Y = _up, Z = -_fwd (since model nose is -Z)
    _mat.makeBasis(_right, _up, _fwd.clone().negate());
    _flightQuat.setFromRotationMatrix(_mat);

    // Apply physical pitch (around local X) and coordinated bank roll (around local Z)
    _pitchQuat.setFromAxisAngle(_localX, this.pitchAngle);
    _rollQuat.setFromAxisAngle(_localZ, this.bankAngle);
    _flightQuat.multiply(_pitchQuat).multiply(_rollQuat);

    // Canonical resting / hover-perch orientation with subtle ecological breathing & pointer curiosity
    const perchBreathX = Math.sin(elapsed * 1.8) * 0.024 + this.pitchAngle * 0.4;
    const perchBreathY = Math.cos(elapsed * 1.25) * 0.032 + hoverScanYaw;
    const perchBreathZ = Math.sin(elapsed * 2.15) * 0.022 + this.bankAngle * 0.35;
    _restEuler.set(
      0.56 - mouseNormY * 0.1 + perchBreathX,
      0.68 + mouseNormX * 0.16 + perchBreathY,
      -0.18 + perchBreathZ,
      'XYZ',
    );
    _restQuat.setFromEuler(_restEuler);

    // Blend smoothly between dynamic flight quaternion and hover-perch showcase quaternion
    const targetQuat = _flightQuat.clone().slerp(_restQuat, clamp(1 - moveBlend, 0, 1));
    this.curQuat.slerp(targetQuat, 1 - Math.exp(-dt * 8.2));

    // 7. Aerodynamic Wing Telemetry coupled to Thrust, Glide, and Hover
    const thrustEffort = clamp(Math.hypot(this.ax, this.ay) / 1400, 0, 1);
    const speedEffort = clamp(speed / 520, 0, 1);

    // Frequency: ~17Hz in glide, ~21Hz in calm hover, up to ~31Hz in sprint burst / pull-up
    const desiredFreq = lerp(
      20.5 + thrustEffort * 8.5 + speedEffort * 3.5,
      10.5,
      this.glideFactor,
    );
    // Amplitude: full stroke on burst/hover, nearly flat locked wings on glide
    const desiredAmp = lerp(
      0.165 + thrustEffort * 0.048,
      0.018,
      this.glideFactor,
    );
    // Real dragonfly forewing-hindwing phase shift:
    // - Counter-phase (~1.35 rad) in hover for smooth lift
    // - Near in-phase (~0.20 rad) during high-thrust sprint/pull-up for peak force
    // - Zero offset during glide
    const activePhaseLag = lerp(1.32, 0.22, clamp(thrustEffort * 1.15, 0, 1));
    const desiredHindLag = lerp(activePhaseLag, 0.05, this.glideFactor);
    // Slight upward V-dihedral during glides
    const desiredDihedral = this.glideFactor * 0.095;
    // High-frequency flutter drops during glide
    const desiredVib = lerp(0.0038 + thrustEffort * 0.0014, 0.0006, this.glideFactor);
    const desiredGhost = lerp(0.85 + thrustEffort * 0.25, 0.06, this.glideFactor);

    const wk = 1 - Math.exp(-dt * 12);
    this.curFlapFreq += (desiredFreq - this.curFlapFreq) * wk;
    this.curFlapAmp += (desiredAmp - this.curFlapAmp) * wk;
    this.curHindLag += (desiredHindLag - this.curHindLag) * wk;
    this.curDihedral += (desiredDihedral - this.curDihedral) * wk;
    this.curWingVib += (desiredVib - this.curWingVib) * wk;
    this.curGhostScale += (desiredGhost - this.curGhostScale) * wk;

    // 8. Wing downwash intensity reaching the water below
    const postAlt = Math.max(0, postSurfY - this.y);
    const altFalloff = clamp(1 - postAlt / 170, 0, 1);
    const beatPower = clamp((1 - this.glideFactor * 0.85) * (0.55 + thrustEffort * 0.45), 0, 1);
    const downwash = altFalloff * altFalloff * beatPower;

    return {
      x: this.x,
      y: this.y,
      z: this.z,
      vx: this.vx,
      vy: this.vy,
      quaternion: this.curQuat,
      wing: {
        flapFreq: this.curFlapFreq,
        flapAmp: this.curFlapAmp,
        hindPhaseLag: this.curHindLag,
        dihedral: this.curDihedral,
        wingVib: this.curWingVib,
        ghostScale: this.curGhostScale,
      },
      downwash,
      tailDipEvent,
      mode: this.mode,
      visible: true,
    };
  }

  private enterMode(next: FlightMode, duration: number) {
    this.mode = next;
    this.modeTime = 0;
    this.modeDuration = duration;
  }
}
