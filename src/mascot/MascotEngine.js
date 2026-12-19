import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import { VRMAnimationLoaderPlugin, VRMLookAtQuaternionProxy } from "@pixiv/three-vrm-animation";
import AnimationController from "./AnimationController.js";
import AssetCacheManager from "./AssetCacheManager.js";
import { STANDING_FILL } from "./UIController.js";

export class MascotEngine {
  constructor(options) {
    this.canvas = options.canvas;
    this.modelUrl = options.modelUrl;
    this.isMobile = options.isMobile ?? false;
    this.sequenceRequest = 0;
    this.reactionRequest = 0;

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.loader = null;
    this.vrm = null;
    this.shadowDisc = null;
    this.lookTarget = new THREE.Object3D();
    this.animationController = new AnimationController();
    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();
    this.hitNdc = new THREE.Vector2();
    this.headScreen = new THREE.Vector3();
    this.interactiveObjects = [];
    this.lastTime = null;
    this.focusPoint = new THREE.Vector3(0, 1.05, 0);
    this.restLookTarget = new THREE.Vector3(0, 1.2, 2.2);
    this.currentLookTarget = new THREE.Vector3(0, 1.2, 2.2);
    this.targetLookTarget = new THREE.Vector3(0, 1.2, 2.2);
    this.unprojectedPointer = new THREE.Vector3();
    this.lookDirection = new THREE.Vector3();
    this.boundingBox = new THREE.Box3();
    this.boundingSize = new THREE.Vector3();
    this.boundingCenter = new THREE.Vector3();
    this.frameId = null;
    this.disposed = false;
    this.paused = true;
    this.hasPointer = false;
  }

  setupScene() {
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(30, 1, 0.01, 30);
    this.camera.position.set(0.08, 1.18, 2.8);
    this.camera.lookAt(this.focusPoint);

    const ambientLight = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 1.65);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    const fillLight = new THREE.DirectionalLight(0xcfe8ff, 0.65);

    keyLight.position.set(0.8, 1.9, 1.6);
    fillLight.position.set(-1.1, 0.9, 0.65);

    this.scene.add(
      ambientLight,
      keyLight,
      fillLight,
      this.lookTarget,
    );
  }

  setupRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: !this.isMobile,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, this.isMobile ? 1.25 : 1.8),
    );
  }

  async init() {
    this.setupRenderer();
    this.setupScene();
    await this.loadModel(this.modelUrl);
    if (this.disposed) return;

    const width = this.canvas.clientWidth || 640;
    const height = this.canvas.clientHeight || 640;
    this.resize(width, height);
  }

  async loadModel(url) {
    this.loader = new GLTFLoader();
    this.loader.crossOrigin = "anonymous";
    this.loader.register(
      (parser) =>
        new VRMLoaderPlugin(parser, {
          autoUpdateHumanBones: true,
        }),
    );
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));

    const gltf = await AssetCacheManager.load(url, "character", this.loader);

    if (this.disposed) {
      VRMUtils.deepDispose(gltf.scene);
      return;
    }

    const vrm = gltf.userData.vrm;
    if (!vrm) {
      VRMUtils.deepDispose(gltf.scene);
      await AssetCacheManager.deleteAsset(url);
      throw new Error(
        "The file loaded successfully, but no VRM data was found.",
      );
    }

    this.vrm = vrm;
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);

    // metaVersion "0" = VRM0, undefined/absent on VRM1 models
    const isVRM0 = vrm.meta?.metaVersion === "0";
    if (isVRM0) {
      VRMUtils.rotateVRM0(vrm);
    }

    this.scene.add(vrm.scene);

    vrm.scene.traverse((object) => {
      if (object.isSkinnedMesh) {
        object.frustumCulled = false;
      }
      if (object.isMesh || object.isSkinnedMesh) {
        this.interactiveObjects.push(object);
      }
    });

    this.fitModel(vrm);

    if (vrm.lookAt) {
      vrm.lookAt.target = this.lookTarget;
      const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      proxy.name = "VRMLookAtQuaternionProxy";
      vrm.scene.add(proxy);
    }

    this.animationController.attach(vrm);
    // Measure a standing pose once, before welcome gestures or custom clips.
    // A VRM in its bind pose has outstretched arms, often as wide as it is tall.
    this.animationController.update(0);
    vrm.update(1 / 60);
    this.frameStandingPose();
  }

  frameStandingPose() {
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const view = new THREE.Matrix4().multiplyMatrices(
      this.camera.projectionMatrix, this.camera.matrixWorldInverse,
    );
    const transform = new THREE.Matrix4();
    const point = new THREE.Vector3();
    const bounds = new THREE.Box3();
    for (const mesh of this.interactiveObjects) {
      if (!mesh.visible || !mesh.geometry.attributes.position) continue;
      transform.multiplyMatrices(view, mesh.matrixWorld);
      for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
        mesh.getVertexPosition(i, point);
        bounds.expandByPoint(point.applyMatrix4(transform));
      }
    }
    const span = bounds.getSize(new THREE.Vector3());
    if (!(span.x > 0 && span.y > 0)) return;
    const center = bounds.getCenter(new THREE.Vector3());
    this.standingAspect = span.x / span.y;
    this.camera.zoom = 2 * STANDING_FILL / span.y;
    // Perspective coordinates span [-1, 1]. Keep the original viewing angle.
    this.camera.setViewOffset(1, 1,
      center.x * this.camera.zoom / 2, -center.y * this.camera.zoom / 2, 1, 1);
  }

  async loadAnimation(url) {
    const gltf = await AssetCacheManager.load(url, "animation", this.loader);
    const animation = gltf.userData.vrmAnimations?.[0];
    if (!animation) {
      if (gltf.scene) VRMUtils.deepDispose(gltf.scene);
      await AssetCacheManager.deleteAsset(url);
      throw new Error("No animation in asset");
    }
    return animation;
  }

  async loadSequence(urls) {
    const request = ++this.sequenceRequest;
    const animations = [];
    for (const url of urls) {
      if (this.disposed || request !== this.sequenceRequest) return;
      try {
        animations.push(await this.loadAnimation(url));
      } catch {
        // Keep playing the remaining poses if an asset was deleted.
        continue;
      }
    }
    if (!this.disposed && request === this.sequenceRequest) {
      this.animationController.loadVRMAs(animations);
    }
  }

  async playAnimationUrl(url) {
    if (!url || this.disposed) return;
    const request = ++this.reactionRequest;
    try {
      const animation = await this.loadAnimation(url);
      if (!this.disposed && request === this.reactionRequest) {
        this.animationController.playOverrideAnimation(animation);
      }
    } catch {
      if (!this.disposed && request === this.reactionRequest) this.triggerReaction();
    }
  }

  fitModel(vrm) {
    // 1. Measure the base model (unscaled, centered)
    vrm.scene.scale.setScalar(1.0);
    vrm.scene.position.set(0, 0, 0);

    this.boundingBox.setFromObject(vrm.scene);
    this.boundingBox.getSize(this.boundingSize);
    this.boundingBox.getCenter(this.boundingCenter);

    const rawHeight = this.boundingSize.y;
    const targetHeight = 1.62;
    const scale = rawHeight > 0 ? targetHeight / rawHeight : 1;
    // Normalize once. User zoom changes the size of the canvas.
    vrm.scene.scale.setScalar(scale);
    vrm.scene.position.set(-this.boundingCenter.x, -this.boundingBox.min.y, -this.boundingCenter.z)
      .multiplyScalar(scale);

    const fitDistance = Math.max(
      3.0,
      (targetHeight /
        (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)))) *
        1.4,
    );

    const focusY = targetHeight * 0.5;
    this.focusPoint.set(0, focusY, 0);

    // Maintain a slight offset for a better angle
    this.camera.position.set(0.08, focusY + 0.05, fitDistance + 0.2);
    this.camera.lookAt(this.focusPoint);

    // Update rest targets for look-at logic
    this.restLookTarget.copy(this.camera.position).setY(focusY + 0.1);
    this.currentLookTarget.copy(this.restLookTarget);
    this.targetLookTarget.copy(this.restLookTarget);
    this.lookTarget.position.copy(this.restLookTarget);
  }

  resize(width, height) {
    if (!this.renderer || !this.camera || width < 2 || height < 2) return;

    // Limit GPU cost on high-DPI and 4K screens without capping the visible size.
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, this.isMobile ? 1.25 : 1.8, 2048 / Math.max(width, height)),
    );
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  setViewportPointer(clientX, clientY) {
    if (!this.camera || !this.vrm?.lookAt || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // A docked character looks toward the pointer relative to its own head.
    const head = this.vrm.humanoid.getRawBoneNode("head");
    if (head) head.getWorldPosition(this.headScreen).project(this.camera);
    else this.headScreen.set(0, 0.7, 0);
    const x = (clientX - rect.left) / rect.width * 2 - 1 - this.headScreen.x;
    const y = 1 - (clientY - rect.top) / rect.height * 2 - this.headScreen.y;
    this.pointerNdc.set(THREE.MathUtils.clamp(x, -1, 1), THREE.MathUtils.clamp(y, -1, 1));
    this.hasPointer = true;
  }

  clearPointer() {
    this.hasPointer = false;
  }

  updateLookTarget(delta) {
    if (!this.camera || !this.vrm?.lookAt) return;

    if (this.hasPointer) {
      this.unprojectedPointer
        .set(this.pointerNdc.x, this.pointerNdc.y * 0.72, 0.36)
        .unproject(this.camera);
      this.lookDirection
        .copy(this.unprojectedPointer)
        .sub(this.camera.position)
        .normalize();
      this.targetLookTarget
        .copy(this.camera.position)
        .add(this.lookDirection.multiplyScalar(2.6));
      this.targetLookTarget.y = THREE.MathUtils.clamp(
        this.targetLookTarget.y,
        this.focusPoint.y - 0.35,
        this.focusPoint.y + 0.55,
      );
    } else {
      this.targetLookTarget.copy(this.restLookTarget);
    }

    const alpha = 1 - Math.exp(-7 * delta);
    this.currentLookTarget.lerp(this.targetLookTarget, alpha);
    this.lookTarget.position.copy(this.currentLookTarget);
  }

  hitTest(clientX, clientY) {
    if (!this.camera || !this.interactiveObjects.length || !this.vrm) return null;

    const rect = this.canvas.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }

    this.hitNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );

    this.raycaster.setFromCamera(this.hitNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveObjects, false);
    if (hits.length === 0) return null;

    const worldBox = this.boundingBox.setFromObject(this.vrm.scene);
    const minY   = worldBox.min.y;
    const totalH = (worldBox.max.y - minY) || 1;
    const ratio  = (hits[0].point.y - minY) / totalH; // 0 = feet, 1 = top of head

    if (ratio >= 0.85) return "head";
    if (ratio >= 0.72) return "chest";
    if (ratio >= 0.62) return "belly";
    if (ratio >= 0.52) return "crotch";
    return "legs";
  }

  setHover(isHovered) {
    this.animationController.setHover(isHovered);
  }

  triggerReaction(type = "wave") {
    this.reactionRequest++;
    this.animationController.triggerReaction(type);
  }

  startLoop() {
    if (this.frameId !== null || this.paused || this.disposed || !this.renderer || !this.vrm) return;

    const render = () => {
      if (this.paused || this.disposed) {
        this.frameId = null;
        return;
      }

      const now = performance.now();
      const delta = Math.min((now - (this.lastTime ?? now)) / 1000, 1 / 30);
      this.lastTime = now;

      if (this.vrm) {
        this.animationController.update(delta);
        this.updateLookTarget(delta);
        this.vrm.update(delta);
      }

      this.renderer.render(this.scene, this.camera);
      this.frameId = window.requestAnimationFrame(render);
    };

    this.frameId = window.requestAnimationFrame(render);
  }

  setPaused(paused) {
    this.paused = Boolean(paused);

    if (this.paused) {
      this.lastTime = null;
      if (this.frameId !== null) {
        window.cancelAnimationFrame(this.frameId);
        this.frameId = null;
      }
      return;
    }

    this.startLoop();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.setPaused(true);
    this.animationController.dispose();

    if (this.vrm) {
      this.scene?.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
      this.vrm = null;
    }

    this.interactiveObjects = [];

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.renderLists.dispose();
      this.renderer.forceContextLoss();
      this.renderer = null;
    }

    if (this.scene) {
      this.scene.clear();
      this.scene = null;
    }

    this.camera = null;
  }
}

export default MascotEngine;
