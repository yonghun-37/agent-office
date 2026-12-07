Author our own engineer characters (phase 1: LOOK only). Work in /home/yonghun/project/agent-office. Read poc/web/src/models.ts, poc/web/src/scene.ts, poc/web/public/manifest.json (team, role colors, character asset/scale/anim settings), poc/tools/assets/ (pipeline), and look at screenshots/office-2-working.png and office-3-meeting.png (scene, camera, palette), research/characters/round2/lineups.png and research/characters/gdevelop/lineups.png (rejected: toy-like/game-ish/cheap/awkward).

## Rules
- No product-code changes in this phase. Don't touch servers 8790/8791, openwebui/, research/characters/round3/. Another Codex job edits poc/ and openwebui/ — do not touch them.
- Work under research/characters/authored/ . Tools: download a portable Blender LTS (4.x, linux x64 tarball from download.blender.org) into poc/.tools/blender/ (gitignored) and drive it headless with Python scripts kept in research/characters/authored/scripts/ (these scripts ARE the source of truth; commit them). Machine: RTX 3060 Ti (WSL), 31 GB RAM. Use Cycles (CUDA/OptiX if it works under WSL, else CPU) or EEVEE if headless GL works; Workbench only as last resort.
- Everything must be our own work (no third-party meshes), so licence is ours.

## Art direction (follow; this is the brief the owner will judge)
- Subject: a small AI analysis team at a semiconductor back-end (후공정) company in Korea: 리더 + 데이터 스튜어드 + 쿼리 엔지니어 + 문서 리서처 + 구조 분석가.
- Style: polished stylized low-poly "product-marketing isometric illustration" people. Clean faceted-but-smooth forms (low poly + weighted normals/auto smooth), matte materials, soft muted colors that sit on the light cleanroom palette (#EEF2F2 page, graphite #1D2529, steel #6B7A80). Role colors from the manifest used as ACCENTS (lanyard, knit, scarf/tie, badge), not full-body primaries.
- Proportions: about 6 heads tall, slightly larger head and hands than real (readable at a zoomed-out isometric camera), NOT chibi, NOT blocky, NOT realistic-uncanny. Pleasant simple faces: small dark eyes, brows, subtle nose, no mouth or a tiny one; hair as clean sculpted shapes with a few variants.
- Clothes (smart casual, distinct silhouettes so they read at ~40 px tall):
  - 리더: navy blazer over light shirt, slacks, short neat hair; slightly taller/stands with confident posture.
  - 데이터 스튜어드: knit sweater (role green accent), glasses, bob hair.
  - 쿼리 엔지니어: rolled-sleeve shirt + vest/fleece, lanyard with ID card, short hair. (Goes into the data fab most often.)
  - 문서 리서처: cardigan over blouse, long hair tied back, holding a tablet/notebook prop as a separate object (optional).
  - 구조 분석가: zip hoodie or half-zip, headphones around the neck, curly/undercut hair.
  - Include gender/age diversity (mix of women/men, one slightly older lead or analyst).
- Cleanroom variant (same identity, same rig): white coverall bunny suit with hood, face mask, goggles/visor optional, boots, gloves; role color as a small badge/stripe on the chest + name tag so members stay distinguishable; face (eyes/brows) still visible.
- Single shared humanoid armature (standard bone names compatible with Mixamo-like naming or our own consistent set) so all members + suits share animations later. Outfits as mesh variants on the same armature (keep each GLB small: target < 400 KB per member after meshopt, tris ~3-6k).

## Deliverables (phase 1)
1. Blender scripts to build the base body, heads/hair variants, outfits, suit, armature + weights (automatic weights OK, check deformation with a quick test pose: arms down idle, sitting, one walk pose).
2. Renders (research/characters/authored/renders/):
   - lineup-office.png: 5 members in A-pose->relaxed idle, 3/4 front view, soft studio light on light background, large.
   - lineup-suit.png: the same 5 in cleanroom suits.
   - turnaround-<member>.png: front/side/back/3-4 for 2 members (leader, query engineer) incl. suit.
   - pose-test.png: one member sitting at a simple desk typing pose + walking pose (to prove the rig deforms well).
   - inscene.png: the 5 members at the PRODUCT camera angle/zoom (orthographic, direction approx normalize(0.45,1.18,1.28), approx 20 px per world unit, member height ~2.18 world units, light floor + simple desks) to prove readability at default zoom; also one at 2x zoom.
3. Exported GLBs (research/characters/authored/export/<member>.glb and <member>-suit.glb, or one GLB with variants) with sizes reported; validate with gltf-transform inspect (reuse poc/tools/assets tooling).
4. Self-critique loop: after first renders, critique against the brief (is it attractive and professional? toy-like? distinct at 40 px?) and do at least 2 iterations. Keep before/after images (renders/iter-*.png).
5. research/characters/authored/NOTES.md (Korean): design decisions, proportions, palette per member, poly/size, what's left for phase 2 (animations: idle, walk, sit, typing, talk/gesture, nod/yes, shake/no, cheer, think; suit gowning transition), known issues.
Final message: short Korean summary + image paths. Do not integrate into poc/web yet.

## UPDATE: style target (overrides the outfit list above where they differ)
Use research/characters/round3/custom-direction.png (and custom-query.png) as the PRIMARY character design reference: a Korean back-end engineering team in muted smart-casual — 리더: navy double-breasted blazer over beige knit, beige slacks, bob hair, blue lanyard; 데이터 스튜어드: older man, sage overshirt over cream knit, charcoal trousers, green lanyard; 쿼리 엔지니어: short-haired woman, blue-gray overshirt, navy wide trousers, white sneakers, blue lanyard; 문서 리서처: young man with round glasses, brown cardigan over light shirt, gray trousers, brown lanyard; 구조 분석가: woman with low ponytail, lilac knit, olive wide trousers, purple lanyard. Cleanroom: white coverall with hood, mask, goggles, gloves, boot covers, role-color arm patch. Translate this into our stylized low-poly 3D look (keep the palette, silhouettes, lanyards and ages; simplify textures into flat/soft materials; keep faces pleasant and simple, readable at small size). Also check research/characters/round3/lineups.png (Rocketbox / Mint realistic teams) only as proportion references. A previous run of this task was stopped early and may have left partial files in research/characters/authored/ and a partial Blender download in poc/.tools/blender/ — verify checksums and reuse or redo.

## UPDATE 2 (latest, overrides proportions and style above): CUTE 3-HEAD-TALL CHARACTERS
The product owner wants CUTE characters, about 3 heads tall (3등신). Keep the team identities, outfits, palette, ages, lanyards and cleanroom suit from UPDATE 1 (custom-direction.png), but render them as cute stylized 3-head-tall figures:
- Big round head (~1/3 of height), large simple eyes (dark ovals with a small highlight), small brows, tiny nose dot or none, small smile, soft blush optional; hair as chunky clean sculpted shapes that clearly differ per member (bob, gray short hair with slightly receding line for the older steward, pixie cut, neat side part + round glasses, low ponytail).
- Short body with soft rounded torso, short limbs, mitten-like or simplified 4-finger hands, small shoes. Clothes as simple readable shapes with the reference colors (blazer lapels, overshirt pockets, cardigan buttons, knit texture via subtle normal/vertex color, wide trousers).
- Look & feel: polished, premium cute (like modern isometric office illustrations / cozy sim games), NOT toy-blocky (no Kenney blocky/voxel), NOT anime, NOT the rejected round-2 Kenney Mini look (crude faces, flat primaries). Matte soft materials, gentle color variation, smooth shading.
- Cleanroom suit: puffy white hooded coverall over the same chibi body, hood framing the face (eyes stay visible), mask over the lower face, small goggles on the hood or eyes, mitten gloves, boot covers, role-color arm patch + name tag. Must still read as the same person (hair fringe peeking out, glasses for the researcher, distinct eye shapes).
- Rig: one shared armature suited to chibi proportions (head bone with large influence region, short limbs) that will support idle bob, walk waddle, sit + typing, talk gesture, nod, head shake, cheer, think pose. Pose-test must show sitting at a desk scaled for these characters with hands reaching the keyboard.
- In-scene check at product camera/zoom is essential: they must read as 5 distinct cute people at ~40 px tall.
Also produce a quick 2D-free comparison: renders/compare-concept.png placing your 3D lineup next to research/characters/round3/custom-direction.png for identity continuity.
