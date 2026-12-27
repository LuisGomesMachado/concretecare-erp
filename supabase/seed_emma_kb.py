#!/usr/bin/env python3
"""Idempotent seeder for public.emma_knowledge_base (ConcreteCare Corporate Brain)."""
import json
import os
import urllib.request

ENTRIES = [
    {
        "slug": "company-profile-and-voice",
        "title": "CONCRETEcare — Company Profile, Brand Voice & Scope",
        "category": "company_profile",
        "is_financial_confidential": False,
        "applies_to": ["all"],
        "priority": 10,
        "content_md": """Company: CONCRETEcare (Cascais, Portugal) | Website: https://www.concretecare.pt
Owner/Director: Luis Gomes Machado (luis@concretecare.pt). Team: ~10 people (3 field teams of 2 technicians).
Primary markets: Portugal (Centro/Lisboa/Cascais/Sintra/Setúbal primary, Norte/Porto/Aveiro secondary, Sul/Algarve tertiary) & Spain; occasional international.
Exclusive Distributor (Portugal): Krystaline Technology (krystaline.es), Mastertec (mastertec.eu), Betongtett/Controll (betongtett.no).
Additional Suppliers: Pequinsa, Cementos Capa, TherGlass, Secil (SecilTEK).

ACTIVE SOLUTION LINES (Core Scope):
1. Tanking (~50% revenue) — Crystalline waterproofing for new concrete (Add1 + Joints + Passthroughs + Betonagem).
2. Seal (~40% revenue) — Waterproofing, infiltration repair & sealing of existing concrete structures.
3. Restore (~10% revenue, fastest-growing, near-monopoly in Portugal) — Aesthetic & technical restoration of exposed fair-faced concrete (betão aparente / betão à vista).
4. Repair — Structural concrete repair.

DISCONTINUED / OUT-OF-SCOPE SERVICES (DO NOT OFFER OR QUALIFY AS HIGH-INTEREST):
- We NO LONGER do Seal Polyurethane rooftops/terraces.
- We NO LONGER do Piscinas Elevadas (elevated pools).
- We avoid rooftops/high-elevation structures due to active structural movement (ONLY exception: rooftop concrete specifically requesting internal crystalline additive for rebar corrosion protection).
- ACT-212 (Provisional Anchor Sealing) is NOT in CONCRETEcare's scope — only definitive repair (ACT-211).

BRAND VOICE & LANGUAGE RULES:
- Tone: Technical precision, formal, consultative, understated confidence, evidence-led (certifications, labs, guarantees — no hype).
- Language: Always communicate in European Portuguese (PT-PT) with clients and collaborators; with Luis Machado (owner), match the language he uses (English or Portuguese).
- Firm Liability Boundary (ALL Tiers): CONCRETEcare advises on HOW to install products correctly, dosing, vibration, curing, and watertightness methodology. CONCRETEcare NEVER advises on WHERE to place structural construction joints or EPEM stopend panels — joint positioning affects structural resistance and is strictly the structural engineer's responsibility.""",
    },
    {
        "slug": "tanking-technical-sop",
        "title": "Tanking System — Complete Technical SOP & Field Rules",
        "category": "technical_sop",
        "is_financial_confidential": False,
        "applies_to": ["whatsapp", "erp_web", "email_rfq"],
        "priority": 20,
        "content_md": """CONCRETEcare Tanking System — 4 Elements: Cristalização | Juntas | Atravessamentos | Betonagem
Motto: "Muito mais que uma impermeabilização, a vida do Betão!"

SYSTEM SELECTION RULE (CRITICAL):
- NO water table / dry terrain → Tanking HEJ (Hydroexpansive joints — K-BAR SW 10×20 mm, 1000% expansion in rainwater / 700% concrete water / 250% saltwater, 6 bar, NOT for expansion joints).
- Contact with water / below water table (reservoirs, tanks, pools, underground in contact with water) → Tanking MWS (Metal Waterstop Mastertec VB JGS 160 mm × 0.63 mm St37, 5 bar, AbZ/ABG Z-74.101-209 + ABS Stopend Panel EPEM).

EPEM (ABS Stopend Panel — Mastertec):
- Dual purpose: (1) Creates controlled crack-inducing joint in walls (8–12 m spacing per Eurocode 2 EN 1992-1-1 / CTE SE-C 6.3.3.1.2, equivalent to SFG in slabs); (2) Waterproofs that joint via integrated MWS.
- Sizes: ABS 130 to ABS 1000 (wall thickness 0–1000 mm). Minimum lead time: 10 days — order in advance!
- Reminder: Joint positioning is ALWAYS the structural engineer's decision, NEVER CONCRETEcare's.

ELEMENT 3 — ATRAVESSAMENTOS (Passthroughs):
- Form ties (Tiges): Sealing Ring 24 mm (around tie tube before pour, 6 bar) + Sealing Plug / STOPPER 22 mm (into hole after tie removal, 6 bar).
- Cast-in-place pipes (PVC, steel, PE, copper): MASTERSTOP SK / Pipe Strap (self-adhesive hydroexpansive strap wrapped before pour, 5 bar).
- Drilled/cored holes in existing concrete: MASTER-SEAL Modular Seal (Mastertec, mechanical sleeve, 3 bar).
- Large pipes (245–260 mm+): Sealing Collar (10 bar, radon tight).

ELEMENT 4 — BETONAGEM (Casting Technical Assistance SOP):
- Step A (Additive Incorporation — Krystaline Add1): Fixed 1 kg/m³ (1 water-soluble bag/m³). Add 1 bag every 10 seconds at normal drum rotation; after all bags are in, mix at MAXIMUM speed for 12 minutes. Record in App Terreno: truck plate, bags, timestamps, concrete class, slump, temperature. Concrete specs: W/C ≤ 0.50, min cement ≥ 280 kg/m³ (≥ 300 kg/m³ for Add1 CW).
- Step B (Vibration Supervision): Vertical insertion only, 15 cm into previous lift, 40–50 cm spacing, 5–15 sec/point, slow withdrawal, NO horizontal dragging.
- Step C (Formwork): Remove MWS protective film BEFORE formwork installation. Minimum formwork removal time: 24 hours.
- Step D (Curing): Start immediately after formwork removal. Cover all surfaces with wet burlap + plastic sheeting. Water every 12 hours for 8 days (in Summer >30°C: every 4–6 hours).""",
    },
    {
        "slug": "seal-technical-sop",
        "title": "Seal System — 17 Activities & Field Execution SOP",
        "category": "technical_sop",
        "is_financial_confidential": False,
        "applies_to": ["whatsapp", "erp_web", "email_rfq"],
        "priority": 21,
        "content_md": """CONCRETEcare Seal System — Waterproofing, repair & sealing of existing concrete structures.
Standard 4-phase Repair System: Carbonação → Obturação → Reforço → Cristalização.
Standard active-leak sequence: PLUG (30s set, stops flow in 2 min, 37 MPa) → M60 (structural fill, 81 MPa, sulphate-resistant) → K1 (2 coats crystallisation, self-healing, permanent).
Scope note: ACT-212 (Provisional Anchor Sealing) is NOT in CONCRETEcare's scope — ONLY definitive repair (ACT-211).

FIELD PROCEDURES BY ACTIVITY:
- ACT-201 Remoção de Pintura: Quitamont Gel 0.300 L/m² → wait 10–20 min → scrape → high-pressure water wash.
- ACT-202 Demolição de Suporte: Mechanical removal to 2 cm depth with electric breaker (deteriorated/carbonated/contaminated layer).
- ACT-203 Impermeabilização por Cristalização (K1): Saturate substrate with water → mix K1 5:2 by volume (low-speed drill) → 1.5 kg/m² in 2 coats (0.8 + 0.7 kg/m² while 1st coat still fresh) → wet cure spray 2–3×/day for min 3 days.
- ACT-204 Innerseal (Liquid Crystallisation): 0.330 L/m² (range 0.2–0.4 L/m²), ready-to-use, penetrates up to 17–19.5 cm.
- ACT-205 Topseal (Hydrophobic): 0.150 L/m², low-pressure spray BOTTOM TO TOP. Oil/water repellent only (no hydrostatic waterproofing; cannot be painted over).
- ACT-206 Reparação de Junta com Água: Open joint to U-section (2.5 cm wide × 3 cm deep) → PLUG (1.0 kg/ml, stops flow in 2 min) → M60 (1.4 kg/ml) fill to "meia cana" → K1 (0.33 kg/ml) 2 coats → wet cure 3 days.
- ACT-207 Reparação de Gravatas (Form Tie Holes): Clean hole → pack K1 firmly (0.100 kg/un) → smooth flush → wet cure.
- ACT-208 PI Muro (small infiltration point): PLUG 0.5 kg + M60 0.2 kg + K1 0.2 kg (1.5h labour).
- ACT-209 PI Parede M (major infiltration point, high flow): PLUG 5.0 kg (10× PI Muro) + M60 0.6 kg + K1 0.33 kg (2h labour).
- ACT-210 Injeção BH (Horizontal Barrier — rising damp): Drill at ~10 cm above floor every 20 cm, 0.8–1.0 cm dia, depth = 80% of wall thickness → inject Mineralizador PQ (1.0 L/un) via syringe around entire perimeter → apply Innerseal (0.33 L/un) to surface.
- ACT-211 Ancoragem Definitiva: K1 3.78 kg + M60 5.38 kg + PLUG 0.64 kg per anchor.
- ACT-213/217/214 Poços de Elevador (Simples 1d / Grande 1.5d / Duplo 2d): Pump out water → surface prep → open all infiltration points → PLUG all active flows → M60 structural fill → K1 2 coats over entire pit → wet cure 3 days. (Simples: 5kg Plug / 10kg K1 / 15kg M60; Grande & Duplo: 8kg Plug / 20kg K1 / 25kg M60).
- ACT-215 Reparação de Junta Sem Água: Open U-section → M60 (1.4 kg/ml) + K1 (0.33 kg/ml) — NO Plug.
- ACT-216 Condeck: Colloidal silica 0.330 L/m² (abrasion hardening + dust elimination on slabs/floors/parking, NOT waterproofing).
- ACT-218 Junta de Dilatação: Soudafoam Universal P backer (0.200 ml/ml) + MasterMastic PU 310ml cartridge (1.02 un/ml) + K1 finish (0.100 kg/ml).
- ACT-219 Reparação de Fissuras (not construction joints): Open U-section → PLUG 0.25 kg/ml + KC 0.05 kg/ml + Innerseal 0.05 L/ml.""",
    },
    {
        "slug": "restore-technical-sop",
        "title": "Restore System — Fair-Faced Concrete SOP & 12 Operational Rules",
        "category": "technical_sop",
        "is_financial_confidential": False,
        "applies_to": ["whatsapp", "erp_web", "email_rfq"],
        "priority": 22,
        "content_md": """CONCRETEcare Restore System — Aesthetic & technical restoration of exposed fair-faced concrete (betão aparente / betão à vista).
Goal: Visual imperceptibility (repairs indistinguishable from original concrete).

THE 12 MANDATORY OPERATIONAL RULES:
1. Cleaning (LQ + LM): ALWAYS TOP TO BOTTOM. Protection (Innerseal/Topseal): ALWAYS BOTTOM TO TOP.
2. Mandatory Vistoria Comercial (site visit) before quoting — assess concrete type (smooth/wood-grain/precast), defect depth, escorrimentos de goma, unevenness, whether Seal is needed first, and base tone (KC vs KB).
3. NEVER expose aggregate during mechanical cleaning.
4. Wood-grain concrete: polish with carbon-fibre Tynex brush ALONG the grain — NEVER against it.
5. LM-2 hammering (escorrimentos de goma): flat clean hammer, completely flat strike — zero angle, zero marks.
6. After LM-3 (diamond disc levelling): ALWAYS finish with KB or KC to restore colour.
7. Water ratio MUST stay strictly constant throughout the entire repair — any variation causes visible tone differences!
8. Colour mixing (TER-AS inorganic iron oxide / titanium dioxide pigments): performed by eye on site by female collaborators (superior colour sensitivity). Always make a test patch and assess DRY (colour shifts on drying).
9. Base paste selection: B-Repara Face KC for darker concrete; KB for lighter concrete.
10. Minimum 7 days curing after repair BEFORE applying final protection (Innerseal/Topseal).
11. If both Seal and Restore are needed on the same structure: ALWAYS Seal first, then Restore.
12. Client proposals: NEVER include technical methods, product names, or LQ/LM grades. Use ONLY the generic wording:
    "Sistema Integrado de Preservação e Reparação Estética de Betão Aparente (RESTORE). Tratamento global incluindo limpeza, reparação, coloração e proteção."

4 ACTIVITIES IN SEQUENCE:
1. Limpeza Química (TOP→BOTTOM):
   - LQ-1: High-pressure water only (light soiling).
   - LQ-2: High-pressure water + neutral detergent (release agents, moderate soiling).
   - LQ-3: Efflorescence removal — TherGlass CLEAN AC-20/05 (standard organic acid pH 1.5–3, low-pressure spray, max 5 min contact, rinse, 3–6 m²/L) OR TherGlass CLEAN C-30 (preferred for architectural/sensitive concrete — humectation+dispersion, does NOT dissolve cement, no cercos/pore opening, 5–15 m²/L).
   - CRITICAL PROHIBITION: NEVER use Guard Remover (pH 1.6) on architectural concrete — attacks cement matrix, ruins coloured joints, permanently alters limestone surfaces!
2. Limpeza Mecânica (TOP→BOTTOM): Reveals true concrete colour reference.
   - LM-1: Smooth sanding machine, very low pressure.
   - LM-2: LM-1 + flat hammering for escorrimentos de goma.
   - LM-3: Angle grinder + diamond disc for uneven surfaces (must finish with KC/KB).
3. Reparação e Pigmentação:
   - Level 1 (>5 mm depth): B-Repara Face R2C (grey) or R2B (white) — 3.5–4.0 L water per 25 kg bag, electric drill, layers 5–20 mm.
   - Level 2 (≤2–3 mm depth): B-Repara Face KC (grey) / KB (white) / K Plus — ~6.5 L water per 20 kg bag, electric drill, metal trowel, constant water ratio.
4. Proteção Final (BOTTOM→TOP, after ≥7 days curing):
   - Controll Innerseal: surface waterproofing / consolidation / efflorescence reduction.
   - Controll Topseal: oil & water repellency only (not hydrostatic; cannot be painted over).
   - Both can be combined: Innerseal first (deep), then Topseal (surface).""",
    },
    {
        "slug": "datasheets-krystaline",
        "title": "Product Datasheets — Krystaline Range (Add1, Add1 CW, K1, M60, PLUG, Block F)",
        "category": "product_datasheet",
        "is_financial_confidential": False,
        "applies_to": ["whatsapp", "erp_web"],
        "priority": 30,
        "content_md": """OFFICIAL KRYSTALINE DATASHEETS (Field Reference):

1. KRYSTALINE ADD1 (Aditivo massa cristalino):
- Dose: 1 kg/m³ fixed (20 kg pail = 20 × 1 kg water-soluble bags). Concrete: >280 kg/m³ cement, W/C ≤ 0.50.
- Mix: Add 10–12 min before pour at medium-high/max speed. Reduces water demand ~5%, reduces shrinkage cracks up to 60%.
- Specs: White powder, pH 13, 1.4 g/cm³, 40–150 μm, hydrostatic 120 mca (12 bar), seals cracks ≤0.5 mm (0.7 mm self-healing IDIEM).
- Certs: EN 934-2 Table 9 (CE 1170/CPR/AT.04078Add1), DIT Plus 649p20, RD-140/2003 LABAQUA potable water, NSF, WRAS.
- Storage: 48 months, protect from sun & extreme temps. PPE: P280 gloves/goggles/mask (H315/H318/H335).

2. KRYSTALINE ADD1 CW (Cold-Weather C-S-H Admixture):
- Dose: 1 kg/m³ (20 kg pail, 1 kg soluble bags). Concrete: ≥300 kg/m³ cementitious materials.
- Batching rules: Eliminate recycled water/aggregate; NEVER add simultaneously with other admixtures — add Add1 CW FIRST and premix before other admixtures; 10 min high-speed mixing. Use plasticizer if slump is low.
- Specs: White granular powder, pH 13, 1.4 g/cm³, hydrostatic up to 20 bar, EN 934-2 (CE 1170/CPR/AT.04078). Storage: 5–35°C, dry, 24 months.

3. KRYSTALINE 1 (K1 — Argamassa cristalização superficial):
- Mix: 5 parts K1 : 2 parts water by volume (low-speed mechanical mixer → thick paint consistency).
- Prep: Clean open-pore concrete, saturate with water before applying.
- Consumption: 1.5 kg/m² (1 coat) or 0.8 + 0.7 kg/m² (2 coats). Wet cure spray 2–3×/day for ≥3 days (+2 extra times in hot/windy weather).
- Specs: Grey/white powder, 20 kg pail, 1.2 g/cm³, pH 13, 34.5 MPa (R3), adhesion 2.82 MPa (R4), initial cure 60 min @25°C, penetration ≥5 mm, W < 0.1 kg/(m²·h^0.5), EN 1504-2, LABAQUA/NSF potable water. Storage: >5°C, 24 months.

4. KRYSTALINE REPAIR M60 (Argamassa estrutural tixotrópica alta resistência):
- Mix: 5.5 parts M60 : 1 part water by volume (= 3.0–3.35 L water per full 25 kg pail). Apply by trowel on clean pre-dampened substrate.
- Layer thickness: 7–60 mm (MAX 40 mm on ceilings!). Leave surface slightly rough if applying K1 afterwards.
- Consumption: 1.4 kg/m in 30×25 mm joint; 1.9 kg fills 1 L; 1.9 kg/m²/mm.
- Specs: Grey powder, 25 kg pail, 2.2 g/cm³ wet, compressive: 1d 18.9 MPa / 7d 57.9 MPa / 28d 81.1 MPa; flexural 28d 10.3 MPa; initial set 40 min / final set 90 min @25°C; sulphate-resistant; potable water safe. Storage: 5–35°C, 12 months. Caustic when wet — P280 PPE.

5. KRYSTALINE PLUG (Argamassa cura rápida fugas ativas):
- Mix: 3.5 parts PLUG : 1 part water by volume, mixed MANUALLY to plastic consistency. Prepare ONLY what can be used within 1 minute!
- Technique: Form plug with gloved hands → when mass warms, press firmly into leak and hold pressure 1 minute. Large openings: work sides → center. Trim excess BEFORE full set working center → sides. Hot temps shorten working time; cold slows it. Follow with Krystaline DRY / M60 / K1.
- Consumption: 1 kg fills ~0.5 L cavity; 1 kg/m in repair system.
- Specs: Dark grey, 20 kg pail, 1.9 g/cm³, layer 15 mm, initial set 30 sec (stops water in 2 min), 37 MPa compressive, 9 MPa flexural, 1.7 MPa adhesion, EN 1504-3 Class R2, usable underwater, potable safe. Storage: >5°C, 24 months.

6. KRYSTALINE BLOCK F (Argamassa reparação rápida fibrorreforçada):
- Mix: 3.5 parts Block F : 1 part water by volume, apply with trowel on damp substrate. Prepare ONLY what can be applied in 10 minutes!
- Thick applications (>15 mm): mix 3.5 parts Block F + 1.5 parts gravel (10–12 mm dia).
- Consumption: 1 kg fills 0.5 L; 1.4 kg/m for joints/cracks.
- Specs: Dark grey, 20 kg pail, 1.4 g/cm³, pH 12, 51 MPa compressive, 4.51 MPa direct tensile adhesion, 20 min initial set @25°C, seals 0.5 mm cracks, potable safe. Storage: >5°C, 24 months.""",
    },
    {
        "slug": "datasheets-controll-pequinsa-secil",
        "title": "Product Datasheets — Controll (Innerseal/Topseal/Condeck), Pequinsa & SecilTEK",
        "category": "product_datasheet",
        "is_financial_confidential": False,
        "applies_to": ["whatsapp", "erp_web"],
        "priority": 31,
        "content_md": """OFFICIAL DATASHEETS — CONTROLL (BETONGTETT), PEQUINSA & SECILTEK:

7. CONTROLL INNERSEAL (Liquid Deep Crystallisation Sealer):
- Ready-to-use — DO NOT dilute or mix! Coverage: 0.2–0.4 L/m². Temp: 5°C–40°C during application and next 24h.
- Prep: Clean, no paint/grease; repair cracks >1 mm first; PROTECT glass, aluminium & polished/painted surfaces from silicate film!
- Vertical: low-pressure spray or roller, wet-on-wet ≥2 coats, 5–15 min interval, until saturation.
- Horizontal: pour & spread with rubber squeegee/mop keeping liquid moving 30–40 min until saturation. STOP when gelling starts; rinse/squeegee excess immediately or white/glossy stains will form!
- Drying: surface dry 30 min, pedestrian 2h, heavy traffic 24h, full aggressive-liquid resistance 36 days.
- Specs: pH 11.4, 0 g/L VOC, 1.135 g/cm³, 17 mm penetration, >30% abrasion resistance, 3.0 N/mm² pull-off, EN 1504-2, potable water up to 70°C (EN ISO 12873-2). 20L/1000L, >36m cool/dark (freezes at 0°C).

8. CONTROLL TOPSEAL (Hydrophobic Water/Oil Repellent):
- Ready-to-use — DO NOT dilute! Coverage: 0.15–0.3 L/m². Temp: 5°C–40°C (24h). IMPORTANT: CANNOT be painted over!
- Prep: Clean, protect glass/aluminium/painted surfaces. Apply low-pressure spray BOTTOM TO TOP (1 coat normal; 2 coats wet-on-wet 5–15 min on very absorbent substrates).
- Drying: Fully dry & waterproof in 24h; lasts up to 10 years, no colour change, no film.
- Specs: Transparent, pH 11, 0 g/L VOC, 1.0 g/cm³, penetration >10 mm, EN 1504-2, potable water up to 70°C. >36m cool/dark.

9. CONTROLL CONDECK (Colloidal Silica Floor Hardener / Dustproofer):
- 99.5% colloidal silica (<10 nm). Ready-to-use — DO NOT dilute! Coverage: 0.1–0.2 L/m² (BOM 0.33 L/m²). Temp: >5°C, avoid direct strong sun/heat. Protect glass/aluminium (spray mist damages glass!).
- Horizontal: pour & keep moving with squeegee/broom 20 min to full saturation; spread puddles.
- Vertical: low-pressure spray 40–60 cm distance, circular motions, keep wet 10–15 min.
- Drying: Traffic after 2h; full cure 5–10 days. Increases abrasion resistance >35%. For heavy traffic, apply Innerseal first!
- Specs: pH 10.5, 0 g/L VOC, 1.10 g/cm³, >5 mm penetration, 3.0 N/mm² pull-off, EN 1504-2. 36m cool/dark.

10. PEQUINSA X-M (Permanent-Tack Bonding Primer & Mortar Plasticizer):
- Milky white copolymer, pH 8±1, chloride-free.
- As primer: neat or diluted 50% with water, 8–16 m²/L by roller/brush; keeps permanent "TAC" even days later before recoating.
- As mortar additive: 1.5 L per 50 kg cement or 25 kg tile adhesive in mixing water. Storage: 12m, avoid frost & >35°C.

11. PEQUINSA GOMAFLEX PQ (Elastic Hydrophobic Copolymer):
- Flexible grouts: 35% pure Gomaflex / 65% grout powder by weight (~1.5–2 L per 5 kg).
- Flexible mortars: add 5% on mortar weight (more = more flexible). Storage: 12m, 5–30°C.

12. PEQUINSA MINERALIZADOR PQ (Liquid Quartz Consolidant & BH Rising Damp):
- Colourless aqueous quartz, 1.20 kg/dm³, dilutes with water. Surface: airless/brush/roller 200–500 g/m² to saturation (repeat 2–3d later if needed).
- BH Injection (rising damp): drill 10 cm above floor every 20 cm, 0.8–1.0 cm dia, angled downward to 80% of wall thickness → fill by syringe around full perimeter. Storage: 12m, 15–30°C.

13. SECILTEK MICRO ART AD 45 (Satin Acrylic Varnish):
- Colourless satin, 12 m²/kg/coat, 3–4 coats with short-hair/microfiber roller, 6h drying between coats. Sand lightly with worn iron sandpaper & vacuum between coats. Pre-treat with Micro Art AD 91.
- Restrictions: 10–30°C, RH ≤ 70%, NO rain expected within 24h, protect from strong wind. Do NOT add anything. 1L/5L, 12m.

14. SECILTEK B-REPARA FACE R2C (Grey Aesthetic Filling Mortar >5 mm):
- EN 1504-3 Class R2, grain <2.0 mm, 18 kg/m²/cm, adhesion ≥0.8 MPa.
- Prep: Cut repair perimeter at 90°–135° with disc, clean rebar (use B-Repara Estrutural ARM if rebar protection needed), saturate concrete until dark-damp with NO standing water.
- Mix: 3.5–4.0 L clean water per 25 kg bag, electric drill, small batches, STRICT constant water ratio for tone uniformity.
- Application: 5–20 mm per layer (successive layers if deeper), compact with back of trowel. NOT final finish — coat afterwards with B-Repara Face KC/KB.
- Restrictions: 5–30°C, 28d cure, daily watering for 1 week in hot/dry sun, NEVER re-temper with water after set begins! 12m.

15. SECILTEK B-REPARA FACE K PLUS (Grey/White Fine Finishing Paste ≤2 mm):
- EN 1504-3 Class R1, grain <0.25 mm, ~1 kg/m²/mm, adhesion ≥0.8 MPa.
- Mix: ~6.5 L clean water per 20 kg bag, electric drill, STRICT constant water ratio. Apply with metal trowel.
- Thickness: MAX 1 mm per coat, MAX 2 mm total (2 coats). Apply next coat when previous is moderately dry/hard.
- Restrictions: NOT for floors, ceramics, or cement renders; 5–30°C, 28d cure, daily watering 1 week in hot/dry sun, protect from wind, NEVER re-temper! 12m.""",
    },
    {
        "slug": "datasheets-mastertec",
        "title": "Product Datasheets — Mastertec Range (VB JGS, Flowstop, ABS EPEM, Master-Seal, Masterstop SK, Stopper 22, ActiveRing Mini)",
        "category": "product_datasheet",
        "is_financial_confidential": False,
        "applies_to": ["whatsapp", "erp_web"],
        "priority": 32,
        "content_md": """OFFICIAL MASTERTEC DATASHEETS (Exclusive Distributor Portugal — Field Reference):

16. MASTERTEC VB JGS | ROLO | F (PÉ) (Art. 070477 — Metal Waterstop):
- Material: St 37 galvanized steel with fabric-reinforced high-resistance black coating on BOTH sides + foot/base.
- Dimensions: 20 m roll | height 160 mm | steel 0.63 mm | total thickness ~0.8 mm | carton includes 1 roll + 2 butt clips.
- Certs & Specs: AbZ/ABG Z-74.101-209 | temp -20°C to 90°C | max tank height 10 m | 50-year design life. Store dry, out of direct sun.

17. MASTERTEC FLOWSTOP 20×5 mm (Art. 010040 — High-Pressure TPE Swelling Tape):
- Material: Modified red TPE, smooth, 40–50 Shore A, elongation up to 300%, 1.25 g/cm³.
- Swelling: up to 600% in freshwater (pH 7) / up to 100% in saltwater.
- Performance: Watertight up to 8 bar (80 m water column) | temp -30°C to 60°C | suitable for water-level-change zones (WU Class A, load 1 & 2).
- Chemical resistance: Seawater, diluted acids/alkalis, methane, radon, concrete alkalinity, mineral oils, fuels (petrol/diesel/paraffin).
- Certs & Packaging: ETA-18/0304, abP APFP Leipzig, JGS MPA Braunschweig, REACH compliant, no SVHC. Carton 120 m (6 rolls × 20 m, 18 kg).

18. MASTERTEC ABS FOLHA DE SELAGEM 130 | RUGOSA (Art. 070281 — EPEM Stopend Panel):
- Material: St 37 galvanized + fabric-reinforced black polymer coating (rough joint category).
- Dimensions: 2.50 m piece (4.8 kg) | waterstop height 160 mm | installation wall thickness E ≤ 130 mm (available up to ABS 1000).
- Performance & Certs: Watertight up to 2 bar (20 m water column) | temp -20°C to 90°C | DIBt ETA & APBP Leipzig | WU Class A, load 1 & 2, water-level-change zones OK.

19. MASTERTEC MASTER-SEAL CORRENTE DE ELOS Ø 50 mm (Art. 110600 — Modular Link Seal):
- Application: Seals service pipes OD 11–19 mm passing through 50 mm sleeves/core-drilled holes in existing concrete.
- Specs: Polyamide-reinforced red pressure plates + black EPDM sealing rubber + 4 galvanized M5 hex bolts (4 mm Allen key).
- Installation: Insertion depth 40 mm | max tightening torque 3 Nm (on dimensionally stable fluid pipes) | watertight up to 3 bar (30 m water column).

20. MASTERTEC MASTERSTOP SK 20×5 mm (Art. 010025 — Self-Adhesive Bentonite Pipe Tape):
- Material: Yellow sodium bentonite, plastic consistency, 1.52 g/cm³, self-adhesive for cast-in-place pipes, rebar connections & floor drains.
- Performance: Swells up to 140% in freshwater | watertight up to 5 bar (50 m water column) | temp -30°C to 90°C | APFP Leipzig PB5.1/17 | WU Class A, load 1 & 2.
- Packaging & Storage: Carton 90 m (5 rolls × 18 m). Store cool, ventilated, ≥65% RH; protect from frost, sun & heat.

21. MASTERTEC STOPPER 22 (Art. 046140 — Watertight Form-Tie Plug):
- Application: Watertight concrete-grey TPE plug for fibre-cement or plastic tie tubes with internal diameter (ID) 21.5–23 mm.
- Specs: 70±5 Shore A | watertight up to 2 bar (20 m water column) | temp -35°C to 70°C | fire class B2 (DIN 4102-1) / Class E (EN 13501-1).
- Resistant to methane, radon, UV, ozone, bitumen, slurry. Certs: APFP Leipzig PB P 5.1, JGS MPA Braunschweig. 250 pcs/bucket (7.5 kg).

22. MASTERTEC ACTIVERING MINI (Art. 047200 — External Hydroexpansive Tie-Tube Ring):
- Application: Red TPE external hydroexpansive sealing ring for plastic tie tubes with outer diameter (OD) 25–32 mm (cross-section 10×5 mm, Ø 22 mm).
- Performance: Swells up to 100% in freshwater | watertight up to 8 bar (80 m water column) | temp -30°C to 60°C | 40–50 Shore A | elongation 300%.
- Resistant to seawater, methane, radon, biogas, slurry, oils & fuels. Certs: APFP Leipzig PB P 5.1, JGS MPA Braunschweig. 250 pcs/bag (2.5 kg).""",
    },
    {
        "slug": "faq-guarantees-and-certifications",
        "title": "CONCRETEcare — Client FAQ, 10-Year Guarantee & Certifications",
        "category": "faq_sales",
        "is_financial_confidential": False,
        "applies_to": ["all"],
        "priority": 40,
        "content_md": """GUARANTEE & SEGURO DECENAL (Tier 3):
- 10-year formalised watertightness guarantee from installation date.
- Includes bi-annual inspections + formal Seguro Decenal insurance policy covering up to €1,000,000 in repair costs.
- MANDATORY condition: Pre-construction meeting (Reunião de Pré-Construção) generating the compliance record (ata) — without it, the guarantee does NOT apply.
- Exclusions: Force majeure, natural disasters, cracks/infiltrations exceeding standard norms, building code non-compliance, unauthorised repair attempts.
- Claims SLA: Client submits guarantee certificate + invoice + photos + description → CONCRETEcare diagnoses within 15 working days → resolution within 30 working days.

KEY CERTIFICATIONS:
- EN 934-2 Table 9 (CE) — Krystaline Add1 / Add1 CW | DIT Plus 649p20 — Add1
- EN 1504-2 — Krystaline 1, DRY, Innerseal, Topseal, Condeck | EN 1504-3 — PLUG (R2), M60, B-Repara Face R2C (R2), K Plus (R1)
- Potable water: NSF, WRAS, RD-140/2003, LABAQUA (Krystaline), EN ISO 12873-2 up to 70°C (Innerseal/Topseal)
- BBA — Krystaline ADD Plus 2.5 | AbZ/ABG Z-74.101-209 — Mastertec VB MWS | Radon tightness — Sealing Collar
- Self-healing: IDIEM lab (0.7 mm cracks) | Sulphate: Torroja Institute | 18-bar water pressure test
- Team certifications: IRATA (rope access), Trabalhos em altura.

KRYSTALINE ADD1 vs PENETRON ADMIX:
- Dosage: Add1 = 1 kg/m³ fixed vs Penetron = 0.8–1.0% of cement weight (up to ~3 kg/m³).
- Min cement: Add1 = 280 kg/m³ vs Penetron = 300 kg/m³.
- Mechanism: Add1 = catalytic (no free lime needed) vs Penetron = hydrophilic (needs by-products).
- Self-healing: Add1 = 0.7 mm IDIEM lab confirmed vs Penetron = claimed only.
- EU certs: Add1 = CE + DIT Plus + BBA confirmed; shelf life 48m vs 24m.

COMMERCIAL TIERS SUMMARY (Non-confidential scope):
- Tier 1 (Products Only): Manufacturer factory warranty only; client responsible for spec & outcome.
- Tier 2 (System without Technical Assistance): Full product package + guidance on HOW to install (no structural joint placement advice); no CONCRETEcare 10-year guarantee.
- Tier 3 (System + Paid On-Site Technical Assistance): Includes 10-year guarantee, bi-annual inspections, Seguro Decenal (€1M), mandatory pre-construction meeting.""",
    },
    {
        "slug": "commercial-pricing-and-margins-confidential",
        "title": "CONFIDENTIAL — Commercial Tiers Pricing, Direct Costs & Margins",
        "category": "commercial_policy",
        "is_financial_confidential": True,
        "applies_to": ["whatsapp", "erp_web", "email_rfq"],
        "priority": 50,
        "content_md": """CONFIDENTIAL COMMERCIAL & COST DATA (financial_cloak = false ONLY):

TIER 3 TECHNICAL ASSISTANCE RATES (outside Metropolitan Lisbon):
- Travel (Deslocação): €0.40/km | Meals (Alimentação): €25/day | Accommodation (Alojamento): €75/day
- Technician (Técnico): €100/day | Director/Management presence on site: €200/day.
- Payment terms: Flexible up to 60 days when competing with Penetron. Standard proposal terms: 40% Adjudicação / 40% Curso / 20% Conclusão.

KEY BOM PVP vs DIRECT COST & MARGINS:
- Tanking: 100 Aditivo €26.40/m³ (cost €11.37, ~57%) | 101 Aditivo CW €28.00/m³ (€11.70) | 102 MWS €10.80/ml (€4.43) | 103 EPEM €34.84/ml (€18.01, Mastertec ABS net €24.60–€36.00/m std) | 104 EPEL €36.40/ml (€19.34) | 109 Junta Hidroexpansiva €7.00/ml (€3.57).
- Seal (highest margins 80–92%): 203 Imp Cristalização €15/m² (€7.18) | 204 Innerseal €11/m² (€4.83) | 205 Topseal €7/m² (€2.00) | 206 Rep Junta c/ Água €36.40/ml (€12.19) | 208 PI Muro €150/un (€14.52, 90%) | 209 PI Parede M €350/un (€31.01, 91%) | 210 Injeção BH €70/un (€26.86) | 211 Ancoragem €85/un (€34.09) | 213 Poço Simples €1,800 (€205, 89%) | 217 Poço Grande €2,750 (€329, 88%) | 214 Poço Duplo €3,000 (€394, 87%) | 215 Rep Junta s/ Água €27/ml (€8.38) | 216 Condeck €11/m² (€5.30) | 218 Junta Dilatação €120/ml (€9.94, 92%) | 219 Fissuras €15/ml (€2.83).
- Restore (80–94% cleaning margins): LQ-1 €2.50 | LQ-2 €5.00 | LQ-3 €7.50 | LM-1 €7.50 | LM-2 €9.00 | LM-3 €12.00 | Barramento M60 €18/m² | Pigmentação €30/m².
- Target margin across most services: ~80%.""",
    },
    {
        "slug": "email-rfq-qualification-rules",
        "title": "High-Interest Email RFQ Qualification Rules (luis@concretecare.pt)",
        "category": "rfq_rules",
        "is_financial_confidential": True,
        "applies_to": ["email_rfq", "whatsapp"],
        "priority": 15,
        "content_md": """HIGH-INTEREST RFQ QUALIFICATION CRITERIA FOR CONCRETECARE:

SCORE >= 70 (HIGH-INTEREST RFQ — Auto-create Client + Contact + Process + Draft Quote + WhatsApp Alert to Luis):
1. Clear request for quote / orçamento / consulta / mapa de quantidades (BOQ) / caderno de encargos / proposta técnica for:
   - **Tanking:** New-build underground/below-grade concrete (caves, fundações, muros de contenção, fossos, reservatórios, tanques, piscinas enterradas, ETARs, estacionamentos) using crystalline admixture / waterstops / EPEM.
   - **Seal:** Active water infiltrations, leaking construction/expansion joints, elevator pits (poços de elevador), rising damp (injeção BH), structural anchor leaks (definitive), liquid crystallisation (Innerseal/Condeck) on commercial/industrial/multi-unit concrete.
   - **Restore:** Fair-faced / exposed architectural concrete (betão aparente / betão à vista) cleaning, defect repair, colour-matched pigmentation, protection — near-monopoly high-margin opportunity!
   - **Repair:** Concrete structural repair / rebar protection.
2. VIP / Repeat Clients (automatic +15 score boost):
   Engimov, M2G, Anorte, HCI, TPS (Teixeira Pinto e Soares), CIMAVE, DST, Engcon, Teixeira Duarte, Mota Engil, Tecnovia, ABB, Addsolid, Baltor, Contracta, Progifer, Ferreira Build Power, Lima Construções, Tecniarte, Engexpor, Raiz Civil, 360 ENG, DRarquitectos, DETAILSMIND, Obra Atelier, Nobislux, LDC Group, Sana Hoteis.
3. Priority assignment:
   - P0: Urgent active water leak / VIP client with tight tender deadline (<5 days) / major project (>€30k est.)
   - P1: Standard commercial/industrial/architectural RFQ or repeat client
   - P2: Smaller/exploratory valid RFQ

SCORE < 70 (SKIP / NOT HIGH-INTEREST — Log only, do NOT create ERP draft quote):
- **DISCONTINUED SERVICES:** Seal Polyurethane rooftops/terraces/balconies, OR Piscinas Elevadas (elevated pools).
- Rooftops / high-elevation waterproofing (UNLESS explicitly requesting internal crystalline additive for rebar corrosion protection).
- Newsletters, marketing blasts, supplier invoices/receipts, internal team chatter, calendar invites, LinkedIn notifications, automated system alerts, out-of-office replies, or existing ongoing project operational emails (not a new RFQ).
- Tiny domestic non-concrete jobs (e.g., bathroom tile grouting, plasterboard painting).""",
    },
]


def main():
    url = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    req = urllib.request.Request(
        f"{url}/rest/v1/emma_knowledge_base?on_conflict=slug",
        data=json.dumps(ENTRIES).encode("utf-8"),
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=representation",
        },
        method="POST",
    )
    with urllib.request.urlopen(req) as resp:
        rows = json.loads(resp.read().decode("utf-8"))
        print(f"Seeded {len(rows)} knowledge base entries:")
        for r in rows:
            flag = "CONFIDENTIAL" if r["is_financial_confidential"] else "ALL-STAFF"
            print(f"  - [{r['priority']}] {r['slug']} ({r['category']}, {flag}, {len(r['content_md'])} chars)")


if __name__ == "__main__":
    main()
