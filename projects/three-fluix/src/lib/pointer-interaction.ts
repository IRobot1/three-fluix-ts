import { Vector2, Raycaster, Camera, Object3D, Plane, Vector3, Matrix4, Intersection, WebGLRenderer, EventDispatcher, Scene, Layers } from 'three';

export enum PointerInteractionLayers {
  SELECTABLE = 1,
  DRAGGABLE = 2,
}

export const PointerEventType = {
  POINTERMOVE: 'pointermove',
  POINTERDOWN: 'pointerdown',
  POINTERUP: 'pointerup',
  POINTERENTER: 'pointerenter',
  POINTERLEAVE: 'pointerleave',
  POINTERMISSED: 'pointermissed',
  CLICK: 'click',
  CONTEXTMENU: 'contextmenu',
  DRAGSTART: 'dragstart',
  DRAG: 'drag',
  DRAGEND: 'dragend',
}

export class PointerInteraction extends EventDispatcher<any> {
  scene: Scene | undefined

  dispose: () => void

  constructor(public renderer: WebGLRenderer, public camera: Camera) {
    super()
    const _pointer = new Vector2();
    const _plane = new Plane();
    const _worldPosition = new Vector3();
    const _intersection = new Vector3();
    const _inverseMatrix = new Matrix4();

    const entered = new Set<Object3D>();
    type Source = number | Object3D;
    let drag: {owner: Source; target: Object3D; position: Vector3; screen?: Vector2; moved: boolean} | undefined;
    let suppressClick: Source | undefined;

    const finishDrag = (cancelled: boolean) => {
      if (!drag) return;
      const previous = drag;
      drag = undefined;
      if (previous.moved || cancelled) suppressClick = previous.owner;
      document.body.style.cursor = 'default';
      previous.target.dispatchEvent<any>({
        type: PointerEventType.DRAGEND, position: previous.position.clone(), cancelled,
        selectIntersects: [], dragIntersects: []
      });
      this.dispatchEvent<any>({ type: PointerEventType.DRAGEND, cancelled });
    };

    const raycaster = new Raycaster();
    const selectableLayer = new Layers()
    selectableLayer.set(PointerInteractionLayers.SELECTABLE)

    const draggableLayer = new Layers()
    draggableLayer.set(PointerInteractionLayers.DRAGGABLE)

    // Pointer Events
    const events: any = {
      'pointermove': 'pointermove',
      'pointerdown': 'pointerdown',
      'pointerup': 'pointerup',
      'click': 'click',
      'contextmenu': 'contextmenu',
      'move': 'pointermove',
      'selectstart': 'pointerdown',
      'selectend': 'pointerup',
      'select': 'click',
    };

    const element = document;

    const onPointerEvent = (event: PointerEvent | MouseEvent) => {
      const owner = 'pointerId' in event ? event.pointerId : 1;
      // Some browser versions dispatch the final click as MouseEvent without a pointerId.
      if (event.type === 'click' && suppressClick !== undefined
        && (suppressClick === owner || (!('pointerId' in event) && typeof suppressClick === 'number'))) {
        suppressClick = undefined;
        return;
      }
      if (event.type === 'pointercancel') {
        if (drag?.owner === owner) finishDrag(true);
        return;
      }
      const rect = renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        if (event.type === 'pointerup' && drag?.owner === owner) finishDrag(true);
        return;
      }
      const inside = event.clientX >= rect.left && event.clientX <= rect.left + rect.width
        && event.clientY >= rect.top && event.clientY <= rect.top + rect.height;
      if (!inside && drag?.owner !== owner) {
        if (event.type === 'pointermove' && !drag) clearEntered();
        if (event.type === 'click' && !drag) this.dispatchEvent<any>({type: PointerEventType.POINTERMISSED});
        return;
      }
      _pointer.x = (event.clientX - rect.left) / rect.width * 2 - 1;
      _pointer.y = -(event.clientY - rect.top) / rect.height * 2 + 1;
      raycaster.setFromCamera(_pointer, camera);
      handleEvent(event.type, owner, new Vector2(event.clientX, event.clientY));
    };

    const visible: Object3D[] = [];
    const clearEntered = () => {
      for (const object of entered) object.dispatchEvent<any>({type: PointerEventType.POINTERLEAVE});
      entered.clear();
    };
    const handleEvent = (type: string, owner: Source, screen?: Vector2) => {
      const kind = events[type];
      if (!kind) return;
      if (drag && drag.owner !== owner) return;
      if (kind === PointerEventType.POINTERDOWN) suppressClick = undefined;
      if (kind === PointerEventType.CLICK && suppressClick === owner) { suppressClick = undefined; return; }
      if (!this.scene) { finishDrag(true); return; }
      visible.length = 0;
      this.scene.traverseVisible(object => visible.push(object));
      if (drag && (!drag.target.parent || !visible.includes(drag.target))) {
        finishDrag(true);
        return;
      }

      raycaster.layers = selectableLayer;
      const selectIntersects = raycaster.intersectObjects(visible, false);
      raycaster.layers = draggableLayer;
      const dragIntersects = raycaster.intersectObjects(visible, false);
      if (drag) {
        const previous = drag;
        if (kind === PointerEventType.POINTERUP) finishDrag(false);
        else if (kind === PointerEventType.POINTERMOVE && raycaster.ray.intersectPlane(_plane, _intersection)) {
          _inverseMatrix.copy(previous.target.parent!.matrixWorld).invert();
          const position = _intersection.applyMatrix4(_inverseMatrix);
          if (previous.screen && screen) previous.moved ||= screen.distanceTo(previous.screen) > 5;
          else previous.moved ||= previous.position.distanceToSquared(position) > 1e-8;
          previous.position.copy(position);
          previous.target.dispatchEvent<any>({type: PointerEventType.DRAG, position: position.clone(), selectIntersects, dragIntersects});
        }
        return;
      }

      const hovered = new Set<Object3D>();
      let capture: Object3D | undefined;
      for (const intersection of selectIntersects) {
        const object = intersection.object;
        if (!object.parent || hovered.has(object)) continue;
        hovered.add(object);
        const uv = intersection.uv;
        const data = uv ? new Vector2(uv.x, 1 - uv.y) : _pointer.clone();
        if (!entered.has(object)) object.dispatchEvent<any>({type: PointerEventType.POINTERENTER, data, intersections: selectIntersects, stop: false});
        const event = {type: kind, data, position: intersection.point.clone(), intersections: selectIntersects, stop: false};
        object.dispatchEvent<any>(event);
        if (event.stop) { capture = object; break; }
      }
      for (const object of entered) if (!hovered.has(object)) object.dispatchEvent<any>({type: PointerEventType.POINTERLEAVE});
      entered.clear();
      hovered.forEach(object => entered.add(object));
      if (!hovered.size && kind === PointerEventType.CLICK) this.dispatchEvent<any>({type: PointerEventType.POINTERMISSED});

      if (kind !== PointerEventType.POINTERDOWN) return;
      // If the foreground handled the input, do not start a drag behind it.
      const hit = capture ? dragIntersects.find(item => item.object === capture) : dragIntersects[0];
      const target = hit?.object;
      if (!target?.parent) return;
      _plane.setFromNormalAndCoplanarPoint(target.getWorldDirection(_plane.normal), _worldPosition.setFromMatrixPosition(target.matrixWorld));
      if (!raycaster.ray.intersectPlane(_plane, _intersection)) return;
      _inverseMatrix.copy(target.parent.matrixWorld).invert();
      const position = _intersection.applyMatrix4(_inverseMatrix);
      drag = {owner, target, position: position.clone(), screen, moved: false};
      target.dispatchEvent<any>({type: PointerEventType.DRAGSTART, position: position.clone(), selectIntersects, dragIntersects});
      if (drag?.target === target) this.dispatchEvent<any>({type: PointerEventType.DRAGSTART});
    };
    const onAbort = () => { finishDrag(true); clearEntered(); };
    const hostWindow = element.defaultView;

    element.addEventListener('pointerdown', onPointerEvent);
    element.addEventListener('pointerup', onPointerEvent);
    element.addEventListener('pointercancel', onPointerEvent);
    hostWindow?.addEventListener('blur', onAbort);
    renderer.xr.addEventListener('sessionend', onAbort);
    element.addEventListener('pointermove', onPointerEvent);
    element.addEventListener('click', onPointerEvent);
    element.addEventListener('contextmenu', onPointerEvent);

    const tempMatrix = new Matrix4();

    const onXRControllerEvent = (event: any) => {
      if (event.target == null) return

      const controller = event.target as Object3D;
      tempMatrix.identity().extractRotation(controller.matrixWorld);

      raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
      raycaster.ray.direction.set(0, 0, - 1).applyMatrix4(tempMatrix);

      handleEvent(event.type, controller)
    }

    const onControllerDisconnected = (event: any) => {
      if (drag?.owner === event.target) finishDrag(true);
    };
    const controller1 = renderer.xr.getController(0);
    controller1.addEventListener('disconnected', onControllerDisconnected);
    controller1.addEventListener('move', onXRControllerEvent);
    controller1.addEventListener('select', onXRControllerEvent);
    controller1.addEventListener('selectstart', onXRControllerEvent);
    controller1.addEventListener('selectend', onXRControllerEvent);

    const controller2 = renderer.xr.getController(1);
    controller2.addEventListener('disconnected', onControllerDisconnected);
    controller2.addEventListener('move', onXRControllerEvent);
    controller2.addEventListener('select', onXRControllerEvent);
    controller2.addEventListener('selectstart', onXRControllerEvent);
    controller2.addEventListener('selectend', onXRControllerEvent);

    this.dispose = () => {

      element.removeEventListener('pointerdown', onPointerEvent);
      element.removeEventListener('pointerup', onPointerEvent);
      element.removeEventListener('pointercancel', onPointerEvent);
      hostWindow?.removeEventListener('blur', onAbort);
      renderer.xr.removeEventListener('sessionend', onAbort);
      element.removeEventListener('pointermove', onPointerEvent);
      element.removeEventListener('click', onPointerEvent);
      element.removeEventListener('contextmenu', onPointerEvent);

      controller1.removeEventListener('disconnected', onControllerDisconnected);
      controller1.removeEventListener('move', onXRControllerEvent);
      controller1.removeEventListener('select', onXRControllerEvent);
      controller1.removeEventListener('selectstart', onXRControllerEvent);
      controller1.removeEventListener('selectend', onXRControllerEvent);
      controller2.removeEventListener('disconnected', onControllerDisconnected);
      controller2.removeEventListener('move', onXRControllerEvent);
      controller2.removeEventListener('select', onXRControllerEvent);
      controller2.removeEventListener('selectstart', onXRControllerEvent);
      controller2.removeEventListener('selectend', onXRControllerEvent);

      onAbort();
      suppressClick = undefined;
    }
  }

}
