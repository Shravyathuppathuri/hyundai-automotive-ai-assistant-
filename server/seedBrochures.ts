import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { db, UPLOAD_ROOT, type DocumentChunkRow, type DocumentRow } from './db.ts';
import { computeFileHash, ingestPdfDocument } from './rag.ts';

interface BrochureSection {
  heading: string;
  body: string[];
}

interface BrochureDefinition {
  filename: string;
  vehicleModel: string;
  title: string;
  subtitle: string;
  pages: Array<{
    pageTitle: string;
    sections: BrochureSection[];
  }>;
}

const BROCHURE_DEFINITIONS: BrochureDefinition[] = [
  {
    filename: 'Hyundai_Alcazar_Brochure_2025.pdf',
    vehicleModel: 'Alcazar',
    title: 'Hyundai ALCAZAR',
    subtitle: 'Official Product Brochure | 6 & 7 Seater Premium Three-Row SUV',
    pages: [
      {
        pageTitle: 'Overview, Dimensions & Powertrain Specifications',
        sections: [
          {
            heading: 'Model Positioning & Seating Architecture',
            body: [
              'The Hyundai Alcazar is a flagship 3-row family SUV offered in both 6-Seater (2nd-row individual Captain Seats with dedicated center console or walkthrough access) and 7-Seater (2nd-row 60:40 split bench seat) configurations.',
              'Exterior Dimensions: Length 4,560 mm | Width 1,800 mm | Height 1,710 mm (with roof rails) | Wheelbase 2,760 mm.',
              'Luggage Capacity: 180 Liters with all three rows upright, expanding to 579 Liters with the third row folded flat.',
            ],
          },
          {
            heading: 'Engine & Transmission Options',
            body: [
              '1.5L Turbo GDi Petrol Engine: 1,482 cc, 4-cylinder Turbocharged Gasoline Direct Injection. Maximum Power: 160 PS (117.5 kW) @ 5,500 rpm. Maximum Torque: 253 Nm @ 1,500 - 3,500 rpm. Available Transmissions: 6-Speed Manual (6MT) and 7-Speed Dual Clutch Transmission (7DCT) with Paddle Shifters and Drive Modes (Eco, Normal, Sport).',
              '1.5L U2 CRDi Diesel Engine: 1,493 cc, 4-cylinder Common Rail Direct Injection. Maximum Power: 116 PS (85 kW) @ 4,000 rpm. Maximum Torque: 250 Nm @ 1,500 - 2,750 rpm. Available Transmissions: 6-Speed Manual (6MT) and 6-Speed Automatic (6AT) with Paddle Shifters.',
              'Traction Modes (DCT / AT): Snow, Mud, and Sand terrain response modes alongside Drive Modes.',
            ],
          },
        ],
      },
      {
        pageTitle: 'Safety, Comfort & Connected Technology',
        sections: [
          {
            heading: 'Standard & Active Safety Suite',
            body: [
              'Standard Safety Across All Variants: 6 Airbags (Driver, Passenger, Side & Curtain), Electronic Stability Control (ESC), Vehicle Stability Management (VSM), Hill-Start Assist Control (HAC), All-Wheel Disc Brakes, ABS with EBD, Rear Parking Sensors, ISOFIX Child Seat Anchors, and Tyre Pressure Monitoring System (TPMS - Highline).',
              'Hyundai SmartSense Level 2 ADAS (19 Features on Platinum & Signature): Forward Collision-Avoidance Assist (Car, Pedestrian, Cyclist, Junction Turning), Smart Cruise Control with Stop & Go, Lane Keeping Assist, Lane Following Assist, Blind-Spot Collision-Avoidance Assist, Rear Cross-Traffic Collision-Avoidance Assist, Driver Attention Warning, and Safe Exit Warning.',
              'Camera & Parking Tech: 360-Degree Surround View Monitor (SVM), Blind-Spot View Monitor (BVM) displayed inside the digital instrument cluster, Front & Rear Parking Sensors, and Rain-Sensing Wipers.',
            ],
          },
          {
            heading: 'Cabin Comfort & Technology Highlights',
            body: [
              'Infotainment & Digital Cockpit: Integrated Dual 10.25-inch HD Screens (10.25-inch HD Touchscreen Navigation + 10.25-inch Multi-Display Digital Cluster).',
              'Audio System: Bose Premium 8-Speaker Sound System with Central Speaker & Subwoofer.',
              'Connectivity: Hyundai Bluelink Connected Car Technology with 70+ features, Over-The-Air (OTA) updates, Voice Commands, and Hyundai Digital Key 2 Touch (NFC smartphone/smartwatch lock & start).',
              'Seating & Climate: Dual-Zone Automatic Temperature Control (DATC), Voice-Enabled Smart Panoramic Sunroof, 8-Way Power Adjustable Driver & Passenger Seats with Driver Memory Function, 1st & 2nd Row Ventilated Seats (6-Seater Signature), 2nd Row Wing-Type Headrests, Thigh Cushion Extension, and Electric Boss Mode.',
              'Convenience: Front & 2nd-Row Wireless Smartphone Chargers, Rear Window Sunshades, Seatback Folding Tables with Cup Holders & Device Slots, and 64-Color Ambient Lighting.',
            ],
          },
        ],
      },
      {
        pageTitle: 'Variant-Wise Feature Breakdown (Executive, Prestige, Platinum, Signature)',
        sections: [
          {
            heading: 'Executive (Entry Variant - 7-Seater)',
            body: [
              'Powertrain: 1.5L Turbo GDi Petrol 6MT and 1.5L U2 CRDi Diesel 6MT.',
              'Exterior & Interior: Quad-Beam LED Headlamps, Horizon LED Positioning Lamp & DRL, R17 Alloy Wheels, Dual-Tone Interior Trim, and 2nd Row 60:40 Split Sliding & Reclining Seats.',
              'Safety & Comfort: 6 Airbags, ESC, VSM, HAC, All-Wheel Disc Brakes, Dual-Zone Automatic Climate Control, Push Button Start/Stop, Rear AC Vents (2nd & 3rd Row), Cruise Control, and Type-C USB Chargers across all 3 rows.',
            ],
          },
          {
            heading: 'Prestige (Value Core Variant - 7-Seater)',
            body: [
              'Powertrain: 1.5L Turbo GDi Petrol 6MT and 1.5L U2 CRDi Diesel 6MT.',
              'Adds over Executive: 10.25-inch HD Touchscreen Infotainment with Bluelink & Built-in Navigation, Voice-Enabled Smart Panoramic Sunroof (Petrol), Wireless Smartphone Charger, Electrically Foldable ORVMs, Rear Camera with Dynamic Guidelines, Ambient Lighting, and Dual-Tone Noble Brown & Haze Navy Interior Trim.',
            ],
          },
          {
            heading: 'Platinum (Tech & ADAS Variant - 6 & 7-Seater)',
            body: [
              'Powertrains: Adds 7DCT (Petrol) & 6AT (Diesel) options alongside 6MT; available in both 6-Seater Captain and 7-Seater Bench layouts.',
              'Adds over Prestige: Hyundai SmartSense Level 2 ADAS (19 Features), 360-Degree Surround View Monitor, Blind-Spot View Monitor, 10.25-inch Full Digital Instrument Cluster, Bose 8-Speaker Premium Sound System, R18 Diamond-Cut Alloy Wheels, Electronic Parking Brake with Auto Hold, Paddle Shifters (DCT/AT), Front Ventilated Seats, 8-Way Power Driver Seat, Rain-Sensing Wipers, and Digital Key (NFC).',
            ],
          },
          {
            heading: 'Signature (Flagship Luxury Variant - 6 & 7-Seater)',
            body: [
              'Powertrains: 1.5L Turbo GDi Petrol 7DCT & 1.5L U2 CRDi Diesel 6AT (available in 6-Seater & 7-Seater).',
              'Adds over Platinum: 2nd-Row Ventilated Captain Seats (6-Seater), 2nd-Row Thigh Cushion Extension & Wing-Type Headrests (6-Seater), 8-Way Power Front Passenger Seat with Boss Mode Controls, Driver Seat Memory Function with Welcome Retract, Dual-Row Wireless Charging Pads (1st & 2nd Row in 6-Seater), Magnetic Dashboard Pad, and Exclusive Dual-Tone Exterior Roof Option.',
            ],
          },
        ],
      },
    ],
  },
  {
    filename: 'Hyundai_Creta_Brochure_2025.pdf',
    vehicleModel: 'Creta',
    title: 'Hyundai CRETA',
    subtitle: 'Official Product Brochure | 5-Seater Mid-Size SUV',
    pages: [
      {
        pageTitle: 'Overview, Dimensions & Powertrains',
        sections: [
          {
            heading: 'Model Positioning & Dimensions',
            body: [
              'The Hyundai Creta is Hyundai’s benchmark 5-seater mid-size SUV engineered for urban agility, highway touring, and commanding road presence.',
              'Exterior Dimensions: Length 4,330 mm | Width 1,790 mm | Height 1,635 mm (with roof rails) | Wheelbase 2,610 mm | Boot Space: 433 Liters.',
            ],
          },
          {
            heading: 'Three Powertrain Options',
            body: [
              '1.5L MPi Naturally Aspirated Petrol: 1,497 cc, 4-cylinder. Max Power: 115 PS @ 6,300 rpm. Max Torque: 144 Nm @ 4,500 rpm. Transmissions: 6-Speed Manual (6MT) and Intelligent Variable Transmission (IVT).',
              '1.5L Turbo GDi Petrol: 1,482 cc, 4-cylinder Turbo. Max Power: 160 PS @ 5,500 rpm. Max Torque: 253 Nm @ 1,500 - 3,500 rpm. Transmission: 7-Speed Dual Clutch Transmission (7DCT) with Paddle Shifters.',
              '1.5L U2 CRDi Diesel: 1,493 cc, 4-cylinder Diesel. Max Power: 116 PS @ 4,000 rpm. Max Torque: 250 Nm @ 1,500 - 2,750 rpm. Transmissions: 6-Speed Manual (6MT) and 6-Speed Automatic (6AT).',
            ],
          },
        ],
      },
      {
        pageTitle: 'Variants, Safety, Comfort & Technology',
        sections: [
          {
            heading: 'Variant Lineup & Progression',
            body: [
              'Variants Offered: E, EX, S, S(O), SX, SX Tech, and SX(O).',
              'Standard Features (E & EX): 6 Airbags, ESC, VSM, HAC, All-Wheel Disc Brakes, TPMS Highline, Rear AC Vents, and 8-inch Touchscreen (EX onwards).',
              'Mid Variants (S & S(O)): LED Headlamps, Horizon LED Positioning Lamp, Cruise Control, Auto Climate Control; S(O) adds Voice-Enabled Smart Panoramic Sunroof, Electric Parking Brake with Auto Hold (IVT/AT), Dual-Zone FATC, and R17 Diamond-Cut Alloys.',
              'Top Variants (SX, SX Tech & SX(O)): Dual 10.25-inch Curvilinear Screens, Bluelink Connected Car + Built-in JioSaavn App, Bose 8-Speaker Sound System, Front Ventilated Seats, 8-Way Power Driver Seat, 360-Degree Surround View Monitor, Blind-Spot View Monitor, and Hyundai SmartSense Level 2 ADAS (19 features on SX Tech & SX(O)).',
            ],
          },
          {
            heading: 'Creta Key Highlights vs Larger Three-Row SUVs',
            body: [
              'With 5-passenger seating and a 2,610 mm wheelbase, the Creta offers a compact 4,330 mm footprint for tighter city parking while delivering a generous 433-liter boot space without folding seats.',
              'It uniquely offers the 1.5L MPi Naturally Aspirated Petrol engine with 6MT/IVT for smoother city commuting, alongside the 1.5L Turbo GDi and 1.5L Diesel shared with larger Hyundai SUVs.',
            ],
          },
        ],
      },
    ],
  },
  {
    filename: 'Hyundai_i20_Brochure_2025.pdf',
    vehicleModel: 'i20',
    title: 'Hyundai i20',
    subtitle: 'Official Product Brochure | Premium 5-Door Hatchback',
    pages: [
      {
        pageTitle: 'Overview, Dimensions, Engine & Variants',
        sections: [
          {
            heading: 'Design, Dimensions & Powertrain',
            body: [
              'The Hyundai i20 is a sporty, European-inspired 5-door premium hatchback built for spirited city driving, high-tech cabin refinement, and weekend versatility.',
              'Exterior Dimensions: Length 3,995 mm | Width 1,775 mm | Height 1,505 mm | Wheelbase 2,580 mm | Boot Space: 311 Liters.',
              'Engine: 1.2L Kappa 4-Cylinder Petrol (1,197 cc). Output with 5-Speed Manual (5MT): 83 PS @ 6,000 rpm and 114.7 Nm @ 4,200 rpm. Output with IVT Automatic: 88 PS @ 6,000 rpm and 114.7 Nm @ 4,200 rpm. Note: No factory CNG option is offered on the standard i20.',
            ],
          },
          {
            heading: 'Variants, Safety & Premium Tech',
            body: [
              'Variants Offered: Era, Magna, Sportz, Sportz(O), Asta, and Asta(O).',
              'Safety Suite: 6 Airbags standard across all variants, Electronic Stability Control (ESC), Vehicle Stability Management (VSM), Hill-Start Assist Control (HAC), ABS with EBD, TPMS Highline, Rear Camera with Dynamic Guidelines, Burglar Alarm, and ISOFIX mounts.',
              'Comfort & Technology: 10.25-inch HD Touchscreen Infotainment & Navigation with Bluelink Connected Car (60+ features), Bose 7-Speaker Sound System with Subwoofer, Electric Sunroof, Ambient Lighting (Soothing Blue), Wireless Smartphone Charger with Cooling Pad, Semi-Digital Cluster with TFT MID, Automatic Climate Control, Rear AC Vents, Sliding Front Center Armrest, Cruise Control, and Leather-Wrapped Steering Wheel.',
              'Sporty Character: Wide 1,775 mm stance, long 2,580 mm wheelbase for generous rear knee room, Z-shaped LED tail lamps, and R16 Diamond-Cut Alloy Wheels (Sportz onwards).',
            ],
          },
        ],
      },
    ],
  },
  {
    filename: 'Hyundai_Aura_Brochure_2025.pdf',
    vehicleModel: 'Aura',
    title: 'Hyundai AURA',
    subtitle: 'Official Product Brochure | Modern Compact Sedan',
    pages: [
      {
        pageTitle: 'Overview, Dimensions, Powertrain & Features',
        sections: [
          {
            heading: 'Sedan Architecture, Dimensions & Powertrains',
            body: [
              'The Hyundai Aura is a refined 5-seater compact 4-door sedan designed for families and daily commuters seeking dedicated enclosed luggage space, effortless urban drivability, and dual-fuel efficiency.',
              'Exterior Dimensions: Length 3,995 mm | Width 1,680 mm | Height 1,520 mm | Wheelbase 2,450 mm | Boot Space: 402 Liters (dedicated enclosed sedan trunk).',
              '1.2L Kappa Petrol Engine: 1,197 cc, 4-cylinder. Max Power: 83 PS @ 6,000 rpm. Max Torque: 113.8 Nm @ 4,000 rpm. Transmissions: 5-Speed Manual (5MT) and Smart Auto AMT.',
              '1.2L Bi-Fuel (Petrol + Hy-CNG) Engine: Factory-fitted CNG system (available in single-cylinder & Hy-CNG Duo dual-cylinder options). Max Power (CNG mode): 69 PS @ 6,000 rpm. Max Torque: 95.2 Nm @ 4,000 rpm. Transmission: 5-Speed Manual (5MT).',
            ],
          },
          {
            heading: 'Variants, Safety & Comfort',
            body: [
              'Variants Offered: E, S, SX, SX+, and SX(O).',
              'Safety Features: 6 Airbags (Driver, Passenger, Side & Curtain), Electronic Stability Control (ESC), Vehicle Stability Management (VSM), Hill-Start Assist Control (HAC), ABS with EBD, Rear Parking Camera with Static Guidelines, TPMS Highline, Headlamp Escort Function, and Burglar Alarm.',
              'Interior Comfort & Tech: 8-inch Touchscreen Display Audio with Smartphone Connectivity (Apple CarPlay & Android Auto), Wireless Smartphone Charger, Automatic Climate Control, Rear AC Vents, Cruise Control, Cooled Glovebox, Height-Adjustable Driver Seat, Rear Center Armrest with Cup Holder, Footwell Lighting, and Type-C Fast USB Charger. Note: Aura does not offer an electric sunroof, Bose audio, or 10.25-inch Bluelink navigation screen.',
            ],
          },
        ],
      },
    ],
  },
];

function createPdfFile(def: BrochureDefinition, outPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);

    def.pages.forEach((page, pageIdx) => {
      if (pageIdx > 0) doc.addPage();

      doc.rect(0, 0, doc.page.width, 84).fill('#002C5F');
      doc
        .fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(20)
        .text(def.title, 50, 24);
      doc
        .fillColor('#CBD5E1')
        .font('Helvetica')
        .fontSize(10)
        .text(`${def.subtitle}  |  Page ${pageIdx + 1} of ${def.pages.length}`, 50, 50);

      doc.y = 108;

      doc
        .fillColor('#0F172A')
        .font('Helvetica-Bold')
        .fontSize(14)
        .text(page.pageTitle);
      doc.moveDown(0.6);

      for (const section of page.sections) {
        doc
          .fillColor('#002C5F')
          .font('Helvetica-Bold')
          .fontSize(11.5)
          .text(section.heading);
        doc.moveDown(0.35);

        for (const para of section.body) {
          doc
            .fillColor('#1E293B')
            .font('Helvetica')
            .fontSize(10)
            .text(para, {
              lineGap: 3,
              align: 'left',
            });
          doc.moveDown(0.45);
        }
        doc.moveDown(0.4);
      }

      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(8.5)
        .text(
          `Official Specification Reference — Hyundai ${def.vehicleModel} (${def.filename})`,
          50,
          doc.page.height - 42
        );
    });

    doc.end();
    stream.on('finish', () => resolve());
    stream.on('error', reject);
  });
}

export async function ensureBaselineTemplates(): Promise<void> {
  const templateCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM documents WHERE user_id IS NULL AND is_preloaded = 1').get() as {
      cnt: number;
    }
  ).cnt;

  if (templateCount > 0) {
    return;
  }

  console.log('Indexing baseline official Hyundai PDF brochure templates...');
  for (const def of BROCHURE_DEFINITIONS) {
    const outPath = path.join(UPLOAD_ROOT, def.filename);
    await createPdfFile(def, outPath);
    const stats = fs.statSync(outPath);
    const fileHash = computeFileHash(outPath);

    const insertResult = db
      .prepare(
        `INSERT INTO documents (
          filename, original_name, vehicle_model, upload_date, file_size, file_hash,
          page_count, chunk_count, processing_status, file_path, is_preloaded, user_id
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 'processing', ?, 1, NULL)`
      )
      .run(
        def.filename,
        def.filename,
        def.vehicleModel,
        new Date().toISOString(),
        stats.size,
        fileHash,
        outPath
      );

    const docId = Number(insertResult.lastInsertRowid);
    try {
      await ingestPdfDocument(docId);
      console.log(`Indexed baseline template: ${def.filename} (Model: ${def.vehicleModel})`);
    } catch (err) {
      console.error(`Failed to index baseline template ${def.filename}:`, err);
    }
  }
}

/**
 * Clones the pre-indexed official baseline brochures and their precomputed vector embeddings
 * into a newly registered user's isolated document library so each user has independent ownership.
 */
export function provisionBaselineBrochuresForUser(userId: number): void {
  const existingUserDocs = (
    db.prepare('SELECT COUNT(*) as cnt FROM documents WHERE user_id = ?').get(userId) as { cnt: number }
  ).cnt;
  if (existingUserDocs > 0) return;

  const templates = db
    .prepare("SELECT * FROM documents WHERE user_id IS NULL AND is_preloaded = 1 AND processing_status = 'indexed' ORDER BY id ASC")
    .all() as DocumentRow[];

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    const insertDocStmt = db.prepare(`
      INSERT INTO documents (
        filename, original_name, vehicle_model, upload_date, file_size, file_hash,
        page_count, chunk_count, processing_status, error_message, file_path, is_preloaded, user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'indexed', NULL, ?, 1, ?)
    `);

    const selectChunksStmt = db.prepare(
      'SELECT * FROM document_chunks WHERE document_id = ? ORDER BY chunk_index ASC'
    );

    const insertChunkStmt = db.prepare(`
      INSERT INTO document_chunks (
        document_id, user_id, vehicle_model, page_number, chunk_index, section_title, content, embedding, embedding_model, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const tpl of templates) {
      const res = insertDocStmt.run(
        tpl.filename,
        tpl.original_name,
        tpl.vehicle_model,
        now,
        tpl.file_size,
        tpl.file_hash,
        tpl.page_count,
        tpl.chunk_count,
        tpl.file_path,
        userId
      );
      const newDocId = Number(res.lastInsertRowid);
      const tplChunks = selectChunksStmt.all(tpl.id) as DocumentChunkRow[];
      for (const ch of tplChunks) {
        insertChunkStmt.run(
          newDocId,
          userId,
          ch.vehicle_model,
          ch.page_number,
          ch.chunk_index,
          ch.section_title,
          ch.content,
          ch.embedding,
          ch.embedding_model,
          now
        );
      }
    }
  });

  tx();
}
