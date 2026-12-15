# Third-party notices

SekerGallery depends on third-party packages and runtime images. The lockfiles are
the authoritative, version-specific inventory. This document highlights
components whose terms materially affect redistribution; it is not a substitute
for the license files shipped by those components.

## Embedding model notice

The optional `services/cuda-embedding` service downloads the default `Qwen/Qwen3-VL-Embedding-2B`
model at runtime from a pinned revision, which is licensed under Apache-2.0. Model weights are not
stored in this repository. Operators remain responsible for reviewing the model card and license
before redistributing downloaded weights.

## Ollama vision tagging

Optional automatic noun tagging uses the external Ollama runtime with the
`qwen3-vl:8b-instruct` model by default. The corresponding
`Qwen/Qwen3-VL-8B-Instruct` model is licensed under Apache-2.0. Neither Ollama nor
the model weights are bundled with the source release; operators download and run
them separately and remain responsible for reviewing their exact runtime versions
and licenses before redistribution.

## Image processing

The browser photo editor uses Photon (`@silvia-odwyer/photon` 0.3.3),
Copyright Silvia O'Dwyer and contributors, under Apache-2.0.
Its WebAssembly binary is bundled locally. Preserve the package's `LICENSE.md`
when redistributing it. Upstream: https://github.com/silvia-odwyer/photon.

Additional browser photo controls adapt published shader formulas from:

- glfx.js, Copyright (C) 2011 Evan Wallace, MIT. Brightness, vibrance,
  unsharp-mask/pyramid convolution, monochrome noise and vignette.
  Source: https://github.com/evanw/glfx.js. Complete notice:
  `third-party/photo-editor/glfx-LICENSE.txt`.
- GPUImage, Copyright (c) 2012 Brad Larson, Ben Cochran, Hugues Lismonde,
  Keitaroh Kobayashi, Alaric Cole, Matthew Clark, Jacob Gundersen, Chris Williams,
  BSD-3-Clause. Highlight/shadow curves, levels and white balance.
  Source: https://github.com/BradLarson/GPUImage. Complete notice:
  `third-party/photo-editor/GPUImage-LICENSE.txt`.

The CPU adaptations, signed inverse curves, luminance-only detail processing,
normalized grain coordinates and slider calibration are documented in
`docs/photo-editor.md`. These are not Adobe or Xiaomi proprietary renderers.

Photography metadata is read with exifr 7.1.3, Copyright (c) 2020 Mike Kovařík,
Mutiny.cz, MIT. Upstream: https://github.com/MikeKovarik/exifr. Complete notice:
`third-party/photo-editor/exifr-LICENSE.txt`.
Only the photography-field whitelist is used; GPS is not parsed.

The Node.js dependency tree includes Sharp distributions that bundle libvips.
Those binary distributions report a combination of Apache-2.0, LGPL-3.0-or-later
and MIT terms depending on platform. Preserve their bundled license notices when
redistributing binary images.

## Complete inventory

The development-only photo workbench includes `fronalpstock.jpg`, a resized
photograph by Hannes Röst, under CC BY-SA 3.0. This photograph is separate from
the Apache-2.0 application source and is excluded from production bundles.
See `apps/web/src/components/media/photo-editor/fixtures/ATTRIBUTION.md` for
source, license, and modification details.

- Node.js: `package-lock.json`
- Containers: `deploy/docker-compose.yml`, `deploy/docker-compose.cloudflare.yml`

Run `npm run oss:check` before a release. A release process should also generate
an SBOM from the exact container images or artifacts being published.

## Photo metadata

Photography metadata is parsed with `exifr` (MIT). Photography metadata remains
in the local application database.

## Camera RAW decoding

`packages/media-core/python` uses rawpy (MIT), NumPy (BSD-3-Clause) and Pillow
(MIT-CMU / Pillow license) in a separate Python environment. rawpy wraps LibRaw,
which is distributed under LGPL-2.1 or CDDL-1.0 terms. Preserve the license files
included with their wheels and any codec libraries when redistributing runtime
images. No camera firmware, camera profile packs, model weights or private RAW
photographs are bundled. Tests generate their own Bayer DNG and video patterns.
Upstream: https://github.com/letmaik/rawpy and https://www.libraw.org/ .

## Camera calibration data

`packages/media-core/python/camera-profiles.json` includes the Fujifilm X-E5
XYZ-to-camera calibration from the RawSpeed contributors' camera database.
Source: https://github.com/darktable-org/rawspeed/commit/70d3725 .
The data is distributed under Creative Commons Attribution-ShareAlike 3.0
(https://creativecommons.org/licenses/by-sa/3.0/). The data remains separately
licensed under those terms; no RawSpeed decoder code is included.

## Basic color quantization

`packages/library-core/src/vendor/quantize.js` uses the MIT-licensed MMCQ
implementation by Nick Rabinowitz, ported to Node.js by Olivier Lesnicki
(Copyright 2014 Olivier Lesnicki), with the raw RGBA histogram variant and
settings inspected in Eagle 4.0 Build 23. Local changes are module export, type annotations,
local-variable scoping, removal of unused arguments and formatting. Upstream: https://github.com/olivierlesnicki/quantize.
Complete license: `third-party/color-search/quantize-LICENSE.txt`.
Eagle's application UI and proprietary filter source are not redistributed.

## Wedding workspace

[elkjs](https://github.com/kieler/elkjs) is distributed under the Eclipse Public License 2.0.
The corresponding source is available from the upstream repository at the version in package-lock.json.
The optional wedding worker includes [Cloudflare cf 1.1.0](https://github.com/cloudflare/cf) under MIT OR Apache-2.0.

React Flow (@xyflow/react)

MIT License

Copyright (c) 2019-2025 webkid GmbH

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
