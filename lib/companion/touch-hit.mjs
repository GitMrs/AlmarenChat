// Uses the current render projection and deformed triangles, not screen thirds.
export function hitCharacter(point, projection, bounds, meshes) {
  if (!projection || !bounds || !Number.isFinite(point.x) || !Number.isFinite(point.y)
    || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1
    || !projection[0] || !projection[5]) return null;
  const x = (point.x * 2 - 1 - projection[12]) / projection[0];
  const y = (1 - point.y * 2 - projection[13]) / projection[5];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  for (const mesh of meshes) {
    if (mesh._opacity <= 0.05 || !mesh._world || !mesh._idx) continue;
    const vertices = mesh._world, indices = mesh._idx;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < vertices.length; i += 2) {
      minX = Math.min(minX, vertices[i]); maxX = Math.max(maxX, vertices[i]);
      minY = Math.min(minY, vertices[i + 1]); maxY = Math.max(maxY, vertices[i + 1]);
    }
    if (x < minX || x > maxX || y < minY || y > maxY) continue;
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const a = (indices[i] & 65535) * 2, b = (indices[i + 1] & 65535) * 2, c = (indices[i + 2] & 65535) * 2;
      if (a + 1 >= vertices.length || b + 1 >= vertices.length || c + 1 >= vertices.length) continue;
      const ax = vertices[a], ay = vertices[a + 1], bx = vertices[b], by = vertices[b + 1], cx = vertices[c], cy = vertices[c + 1];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (!Number.isFinite(area) || Math.abs(area) < 1e-10) continue;
      const u = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
      const v = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / area;
      if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) {
        const height = bounds.maximumY - bounds.minimumY;
        if (!(height > 0)) return null;
        const ratio = (y - bounds.minimumY) / height;
        return ratio < 0.14 ? 'head' : ratio < 0.29 ? 'face' : 'body';
      }
    }
  }
  return null;
}

// Paired iris meshes in the two local rigs. Outfit exports may prefix their IDs.
export function eyeLocator(character, meshes, bounds) {
  const ids = character === 'nari' ? ['ArtMesh76', 'ArtMesh162'] : ['ArtMesh217', 'ArtMesh112'];
  const eyes = ids.map(id => meshes.find(mesh => mesh.id?.split('.').pop() === id));
  const height = bounds.maximumY - bounds.minimumY;
  function center(mesh, axis) {
    const v = mesh?._world;
    if (!v?.length) return NaN;
    let sum = 0;
    for (let i = axis; i < v.length; i += 2) sum += v[i];
    return sum * 2 / v.length;
  }
  // Keep face scale stable when the head turns or the character blinks.
  const spacing = Math.abs(center(eyes[0], 0) - center(eyes[1], 0));
  return () => {
    const x = (center(eyes[0], 0) + center(eyes[1], 0)) / 2;
    const y = (center(eyes[0], 1) + center(eyes[1], 1)) / 2;
    if (spacing > 0 && Number.isFinite(x + y)) return { x, y, spacing };
    return { x: (bounds.minimumX + bounds.maximumX) / 2, y: bounds.minimumY + height * 0.11, spacing: height * 0.053 };
  };
}

// Approximate landmarks in eye-spacing units, after the visible triangle test.
export function touchArea(dx, dy) {
  const x = Math.abs(dx);
  if (dy < -0.95) return 'crown';
  if (dy < 1.15) {
    if (x > 1.02) return 'hair';
    if (dy < -0.25) return 'forehead';
    if (x > 0.38) return 'cheek';
    if (dy < 0.38) return 'nose';
    return dy < 0.75 ? 'mouth' : 'chin';
  }
  if (dy < 1.75 && x < 0.52) return 'neck';
  if (dy < 2.4 && x > 0.75) return 'shoulder';
  if (dy < 7.8 && x > 1.45) return dy > 5.5 ? 'hand' : 'arm';
  if (dy < 4) return 'chest';
  if (dy < 5.7) return 'belly';
  if (dy < 8.2) return 'hips';
  return dy < 15 ? 'legs' : 'feet';
}

export function contactAt(point, projection, bounds, meshes, eyes) {
  if (!hitCharacter(point, projection, bounds, meshes)) return null;
  const dx = ((point.x * 2 - 1 - projection[12]) / projection[0] - eyes.x) / eyes.spacing;
  const dy = ((1 - point.y * 2 - projection[13]) / projection[5] - eyes.y) / eyes.spacing;
  const area = touchArea(dx, dy);
  const region = ['hair', 'crown', 'forehead'].includes(area) ? 'head' : dy < 1.15 ? 'face' : 'body';
  return { area, region, side: -Math.tanh(dx * 2), lift: Math.tanh(dy - 0.25) };
}
