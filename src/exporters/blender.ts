// Blender export: a Python script that rebuilds the specimen as a
// shader node tree, so the numbers stay editable inside Blender
// instead of freezing into a baked PNG.
//
// It is an approximation and says so in the script header: Blender's
// noise is not this noise, and its 3D textures do not wrap on a UV
// tile the way the GLSL lattice does. Palette, contrast, grain,
// roughness, scale, seed and pattern temperament carry over; the
// exact blotches do not. For an exact tile, bake the GLSL to PNG.

import type { MaterialParams } from '../core/types';
import { normalizeParams, rgbToHex } from './glsl';

export interface BlenderOptions {
  /** Material name in Blender. Default "Specimen". Re-running replaces it. */
  name?: string;
  /** Assign to the active object when there is one. Default true. */
  assignToActive?: boolean;
}

/**
 * The material as portable JSON: normalized params, palette in ramp
 * order with hex alongside, ready to save, diff, or hand-edit and
 * feed back into any exporter.
 */
export function exportMaterialJSON(params: Partial<MaterialParams> = {}): string {
  const p = normalizeParams(params);
  return JSON.stringify(
    {
      format: 'specimen-material',
      version: 1,
      pattern: p.pattern,
      palette: p.palette.map((c) => ({ ...c, hex: rgbToHex(c) })),
      contrast: p.contrast,
      grain: p.grain,
      roughness: p.roughness,
      scale: p.scale,
      tile: p.tile,
      seed: p.seed,
    },
    null,
    2,
  );
}

/**
 * A self-contained Blender Python script (Scripting workspace → Run,
 * or `blender --background --python specimen.py`). Builds:
 *
 *   TexCoord → Mapping → pattern texture → Map Range (contrast)
 *     → Color Ramp (palette) → Principled BSDF base colour
 *   pattern texture → Map Range → Principled roughness (variation
 *     around the measured value, not a flat number)
 *   fine noise → Bump → Principled normal (grain you can feel)
 *   fine noise → overlay mix on the base colour (speckle)
 *
 * Pattern mapping: rust/concrete/custom → Noise (distorted, detail
 * high), ink → Noise through a tight ramp, condensation → Voronoi
 * distance. Seed offsets the mapping and the noise W dimension.
 */
export function exportBlender(
  params: Partial<MaterialParams> = {},
  options: BlenderOptions = {},
): string {
  const p = normalizeParams(params);
  const name = (options.name ?? 'Specimen').replace(/["\\]/g, '');
  const assign = options.assignToActive ?? true;
  const data = JSON.stringify({
    name,
    assign,
    pattern: p.pattern,
    palette: p.palette.map((c) => [c.r / 255, c.g / 255, c.b / 255]),
    paletteHex: p.palette.map(rgbToHex),
    contrast: p.contrast,
    grain: p.grain,
    roughness: p.roughness,
    scale: p.tile ? p.tilePeriod : p.scale,
    tile: p.tile,
    seed: p.seed,
  });

  return `# Specimen material for Blender — ${p.pattern}
# Palette (dark to light): ${p.palette.map(rgbToHex).join('  ')}
# contrast ${p.contrast.toFixed(3)}  grain ${p.grain.toFixed(3)}  roughness ${p.roughness.toFixed(3)}
# scale ${p.scale}  tile ${p.tile ? 'yes' : 'no'}  seed ${p.seed}
#
# Run from Blender's Scripting workspace. Re-running replaces the
# material of the same name. This rebuilds the material's numbers as
# an editable node tree; Blender's noise is not the shader's noise,
# so the temperament matches and the exact blotches do not.

import json

import bpy

PARAMS = json.loads(${JSON.stringify(data)})


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def socket(node, names, index=None):
    # Socket names drift between Blender versions ("Specular" became
    # "Specular IOR Level"); try the names, fall back to position.
    for name in names:
        if name in node.inputs:
            return node.inputs[name]
    return node.inputs[index] if index is not None else None


def make_node(nodes, type_, x, y):
    node = nodes.new(type_)
    node.location = (x, y)
    return node


def build_material(params):
    existing = bpy.data.materials.get(params["name"])
    if existing:
        bpy.data.materials.remove(existing)
    material = bpy.data.materials.new(params["name"])
    material.use_nodes = True
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()

    output = make_node(nodes, "ShaderNodeOutputMaterial", 900, 0)
    principled = make_node(nodes, "ShaderNodeBsdfPrincipled", 620, 0)
    links.new(principled.outputs["BSDF"], output.inputs["Surface"])

    # Coordinates: UV when the material is meant to tile, generated
    # otherwise so it still wraps a mesh with no UVs worth having.
    coords = make_node(nodes, "ShaderNodeTexCoord", -900, 0)
    mapping = make_node(nodes, "ShaderNodeMapping", -720, 0)
    scale = params["scale"]
    mapping.inputs["Scale"].default_value = (scale, scale, scale)
    seed = params["seed"]
    mapping.inputs["Location"].default_value = (seed * 0.37, seed * 0.73, seed * 0.19)
    links.new(coords.outputs["UV" if params["tile"] else "Generated"],
              mapping.inputs["Vector"])

    # The pattern texture: where on the palette ramp each point sits.
    pattern = params["pattern"]
    if pattern == "condensation":
        texture = make_node(nodes, "ShaderNodeTexVoronoi", -520, 0)
        texture.feature = "DISTANCE_TO_EDGE"
        if "Scale" in texture.inputs:
            texture.inputs["Scale"].default_value = 2.0
        field = texture.outputs["Distance"]
    else:
        texture = make_node(nodes, "ShaderNodeTexNoise", -520, 0)
        # 4D noise lets the seed pick a slice of the field, the same
        # job it does in the shader's hash.
        try:
            texture.noise_dimensions = "4D"
            texture.inputs["W"].default_value = seed * 0.61
        except (AttributeError, KeyError):
            pass
        texture.inputs["Scale"].default_value = 1.0
        texture.inputs["Detail"].default_value = 6.0 if pattern == "concrete" else 5.0
        rough = socket(texture, ["Roughness"], 4)
        if rough:
            rough.default_value = 0.65
        distortion = socket(texture, ["Distortion"], 5)
        if distortion:
            # Domain warp, roughly: rust and ink bleed, concrete less.
            distortion.default_value = {"rust": 0.6, "ink": 0.9}.get(pattern, 0.35)
        field = texture.outputs["Fac"]
    links.new(mapping.outputs["Vector"], texture.inputs["Vector"])

    # Contrast as a remap around the midpoint, clamped — the same
    # curve the shader applies before the ramp.
    contrast = make_node(nodes, "ShaderNodeMapRange", -320, 0)
    spread = 0.3 + params["contrast"] * 0.8
    contrast.inputs["From Min"].default_value = 0.5 - spread / 2
    contrast.inputs["From Max"].default_value = 0.5 + spread / 2
    contrast.inputs["To Min"].default_value = 0.0
    contrast.inputs["To Max"].default_value = 1.0
    if hasattr(contrast, "clamp"):
        contrast.clamp = True
    links.new(field, contrast.inputs["Value"])

    # Palette ramp, dark to light. Ink gets its stops pulled tight so
    # pigment feathers at the edge instead of washing across.
    ramp = make_node(nodes, "ShaderNodeValToRGB", -120, 0)
    palette = params["palette"]
    elements = ramp.color_ramp.elements
    while len(elements) < len(palette):
        elements.new(0.5)
    for i, colour in enumerate(palette):
        stop = elements[i]
        t = i / max(1, len(palette) - 1)
        if pattern == "ink":
            t = 0.32 + t * 0.36
        stop.position = t
        stop.color = tuple(srgb_to_linear(c) for c in colour) + (1.0,)
    links.new(contrast.outputs["Result"], ramp.inputs["Fac"])

    base_colour = ramp.outputs["Color"]

    # Grain: fine speckle overlaid on the colour, and the same noise
    # driving bump so the surface catches light like it should.
    grain_noise = make_node(nodes, "ShaderNodeTexNoise", -320, -340)
    grain_noise.inputs["Scale"].default_value = 36.0
    grain_noise.inputs["Detail"].default_value = 2.0
    links.new(mapping.outputs["Vector"], grain_noise.inputs["Vector"])

    if params["grain"] > 0.01:
        try:
            mix = make_node(nodes, "ShaderNodeMixRGB", 140, 60)
            mix.blend_type = "OVERLAY"
            mix.inputs["Fac"].default_value = params["grain"] * 0.45
            links.new(base_colour, mix.inputs["Color1"])
            links.new(grain_noise.outputs["Color"], mix.inputs["Color2"])
            base_colour = mix.outputs["Color"]
        except RuntimeError:
            pass  # older/newer node set; bump below still carries grain

    links.new(base_colour, principled.inputs["Base Color"])

    bump = make_node(nodes, "ShaderNodeBump", 360, -260)
    bump.inputs["Strength"].default_value = 0.15 + params["grain"] * 0.6
    bump.inputs["Distance"].default_value = 0.02
    links.new(grain_noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], principled.inputs["Normal"])

    # Roughness varies with the pattern around the measured value
    # instead of sitting flat: pits and pigment are not as matte as
    # the ground they sit in.
    rough_range = make_node(nodes, "ShaderNodeMapRange", 140, -180)
    centre = params["roughness"]
    rough_range.inputs["From Min"].default_value = 0.0
    rough_range.inputs["From Max"].default_value = 1.0
    rough_range.inputs["To Min"].default_value = max(0.0, centre - 0.18)
    rough_range.inputs["To Max"].default_value = min(1.0, centre + 0.12)
    if hasattr(rough_range, "clamp"):
        rough_range.clamp = True
    links.new(field, rough_range.inputs["Value"])
    links.new(rough_range.outputs["Result"], principled.inputs["Roughness"])

    specular = socket(principled, ["Specular IOR Level", "Specular"])
    if specular:
        specular.default_value = 0.5 * (1.0 - centre)

    return material


material = build_material(PARAMS)

if PARAMS["assign"] and bpy.context.active_object is not None:
    obj = bpy.context.active_object
    if obj.data is not None and hasattr(obj.data, "materials"):
        if obj.data.materials:
            obj.data.materials[0] = material
        else:
            obj.data.materials.append(material)

print("Specimen: built material %r (%s)" % (material.name, PARAMS["pattern"]))
`;
}
