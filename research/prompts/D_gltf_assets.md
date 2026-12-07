You are a research agent. Use web search extensively. Do NOT write code.

Context: We are building a 3D "virtual office" (Three.js, orthographic isometric camera, low-poly style) that visualizes an AI agent working, themed as a SEMICONDUCTOR BACK-END (assembly/packaging/test) line. Standard asset format = glTF/GLB. Only FREE, publicly available assets usable in an internal corporate tool (commercial use allowed).

Zones/stations we need (agent action -> station):
- receiving (lot start): FOUP / wafer carrier, load port, shelves/stocker
- retrieval (document search): inspection machine / AOI / microscope, server racks or archive shelves
- tool call: generic automated equipment cell, robot arm, control panel/monitor
- reasoning: wire bonder-like precision machine (any lab/precision machine)
- answer assembly: press / molding machine, conveyor
- verification: test handler / tester rack / PASS-FAIL trays
- delivery: packing station, boxes, reels, conveyor, shipping dock
- environment: cleanroom floor/walls, airlock/air shower, ceiling rail (OHT), lighting, monitors/dashboards
- characters: humanoid low-poly character(s) WITH animations (idle, walk, typing/working, cheer, error/confused) ideally rigged; something that could pass as a cleanroom bunny suit (white hooded suit) or easy to recolor.

Tasks (answer in Korean, markdown):
1. Candidate asset packs per category from sources like Kenney, Quaternius, KayKit (Kay Lousberg), Poly Pizza, Sketchfab (CC0/CC-BY downloadable), Poly Haven, OpenGameArt, itch.io, Mixamo (note its license specifics), ambientCG etc. For each: name, URL, license (exact: CC0 / CC-BY 4.0 / custom), glTF available natively or needs conversion, animated or not, style (low-poly/flat/realistic), approx poly count/size if known.
2. Recommend ONE coherent style family (packs that visually match) covering as many stations as possible, and list the gaps that must be built from primitives or kitbashed.
3. Character recommendation with animation clip list and how to make a bunny-suit look (recolor/material swap).
4. Practical pipeline notes: normalizing scale/origin/clip names, gltf-transform compression (meshopt/draco, texture resize), attribution file format.
Verify licenses on the actual asset pages; mark anything unverified as "미검증". Include URLs.
