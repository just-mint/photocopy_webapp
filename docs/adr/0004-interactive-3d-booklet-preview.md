# Lazy-loaded Three.js WebGPU/TSL 3D booklet preview on the customer order form

We render an interactive 3D print/booklet preview using Three.js (`three/webgpu` `WebGPURenderer` and node materials) that updates paper size, duplex stack thickness, cover material, and finishing geometry (staple, cloth tape spine, spiral coil rings, lamination) live as customers choose print options. To protect fast mobile counter QR loads, the 3D canvas is dynamically imported client-side (`ssr: false`), stays collapsible on mobile below the upload dropzone, uses procedural document textures plus real first-photo mapping (avoiding a 1.5 MB PDF.js worker bundle), and degrades automatically to WebGL 2 or a 2D preview card when GPU features are unavailable.

## Considered Options

- **Static 2D icons only**: Lighter, but less clear to non-technical walk-in customers trying to distinguish tape binding, spiral binding, clear plastic covers, and duplex thickness.
- **Full PDF page-1 rasterization via `pdfjs-dist`**: Rejected for v1 to avoid shipping a multi-megabyte PDF worker bundle over mobile 4G networks.
