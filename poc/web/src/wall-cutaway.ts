import { Box3, Group, Ray, Vector3 } from 'three';

export interface CutawayWall { root: Group; bounds: Box3 }

export function cutawayWall(root: Group): CutawayWall {
  // Keep the full-height envelope for testing even while the visible mesh is lowered.
  root.userData.editorPassThrough = true;
  return { root, bounds: new Box3().setFromObject(root) };
}

const sightline = new Ray();
const hit = new Vector3();

export function updateCutaways(walls: CutawayWall[], people: readonly Vector3[], towardCamera: Vector3) {
  sightline.direction.copy(towardCamera);
  let changed = false;
  for (const wall of walls) {
    const blocked = people.some(feet => {
      sightline.origin.copy(feet);
      sightline.origin.y += .42;
      return !!sightline.intersectBox(wall.bounds, hit);
    });
    const height = blocked ? .22 : 1;
    if (wall.root.scale.y !== height) {
      wall.root.scale.y = height;
      changed = true;
    }
  }
  return changed;
}
