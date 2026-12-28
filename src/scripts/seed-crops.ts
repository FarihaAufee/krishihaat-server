import dotenv from "dotenv";
import mongoose from "mongoose";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getMongoConnection } from "../config/db.js";
import {
  listCategoryEntries,
  type CropCategoryEntry,
} from "../modules/crops/category-catalog.service.js";
import { Crop, type CropDocument } from "../modules/crops/crop.model.js";

const SEED_DATABASE = "krishihaat_auth_test";
const INTENDED_CATEGORIES = [
  "Vegetables",
  "Fruits",
  "Rice & Cereals",
  "Pulses",
  "Spices",
  "Oilseeds",
  "Flowers",
  "Other Crops",
] as const;

type CropSeed = Pick<
  CropDocument,
  "name" | "category" | "categoryKey" | "season" | "description" | "isActive"
>;

type IntendedCategory = (typeof INTENDED_CATEGORIES)[number];
type IntendedCategoryEntry = CropCategoryEntry & {
  displayName: IntendedCategory;
};
type CropSample = Pick<CropSeed, "name" | "season" | "description">;

const samplesByCategory: Record<IntendedCategory, CropSample[]> = {
  Vegetables: [
    { name: "Tomato", season: "Winter", description: "A widely grown vegetable crop for fresh markets and cooking." },
    { name: "Eggplant", season: "Year-round", description: "A warm-season vegetable commonly cultivated across Bangladesh." },
  ],
  Fruits: [
    { name: "Mango", season: "Summer", description: "A popular Bangladeshi orchard fruit harvested in the summer." },
    { name: "Guava", season: "Monsoon", description: "A fragrant, locally grown fruit suited to warm, humid conditions." },
  ],
  "Rice & Cereals": [
    { name: "Aman Rice", season: "Monsoon", description: "A major rain-fed rice crop grown during the monsoon season." },
    { name: "Maize", season: "Winter", description: "A versatile cereal crop cultivated for food and animal feed." },
  ],
  Pulses: [
    { name: "Lentil", season: "Winter", description: "A cool-season pulse crop and an important source of plant protein." },
    { name: "Mung Bean", season: "Summer", description: "A short-duration pulse crop suitable for warm growing conditions." },
  ],
  Spices: [
    { name: "Turmeric", season: "Monsoon", description: "A tropical rhizome crop valued as a cooking spice." },
    { name: "Chili Pepper", season: "Winter", description: "A widely cultivated spice crop used fresh and dried." },
  ],
  Oilseeds: [
    { name: "Mustard", season: "Winter", description: "A cool-season oilseed crop commonly grown after rice." },
    { name: "Sesame", season: "Summer", description: "A warm-season oilseed crop that grows well in well-drained soil." },
  ],
  Flowers: [
    { name: "Marigold", season: "Winter", description: "A popular flower crop grown for local markets and celebrations." },
    { name: "Rose", season: "Winter", description: "A commercially grown flower suited to well-managed garden plots." },
  ],
  "Other Crops": [
    { name: "Jute", season: "Monsoon", description: "A traditional fibre crop grown in warm, humid conditions." },
    { name: "Sugarcane", season: "Year-round", description: "A long-duration tropical crop cultivated for sugar production." },
  ],
};

const getUriDatabaseName = (uri: string): string => {
  let databaseName: string;
  try {
    databaseName = decodeURIComponent(new URL(uri).pathname.replace(/^\/+/, ""));
  } catch {
    throw new Error("MONGODB_URI must contain a valid database name.");
  }

  if (!databaseName) {
    throw new Error("MONGODB_URI must contain a database name.");
  }

  return databaseName;
};

export const selectIntendedCategories = (
  catalog: CropCategoryEntry[],
): IntendedCategoryEntry[] => {
  const selected: IntendedCategoryEntry[] = [];
  const problems: string[] = [];

  for (const name of INTENDED_CATEGORIES) {
    const matches = catalog.filter((category) => category.displayName === name);
    if (matches.length === 0) {
      problems.push(`missing "${name}"`);
    } else if (matches.length > 1) {
      problems.push(`duplicate entries for "${name}"`);
    } else if (!matches[0].isActive) {
      problems.push(`inactive "${name}"`);
    } else {
      selected.push({ ...matches[0], displayName: name });
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `Cannot seed crops; required categories must each exist exactly once and be active: ${problems.join(", ")}.`,
    );
  }

  return selected;
};

const makeSeedPlan = (categories: IntendedCategoryEntry[]): CropSeed[] => {
  const usedNames = new Set<string>();
  const seeds: CropSeed[] = [];

  for (const category of categories) {
    for (const sample of samplesByCategory[category.displayName]) {
      const normalizedName = sample.name.toLocaleLowerCase();
      if (usedNames.has(normalizedName)) {
        throw new Error(
          `Sample crop name "${sample.name}" is assigned to multiple categories.`,
        );
      }
      usedNames.add(normalizedName);
      seeds.push({
        ...sample,
        category: category.displayName,
        categoryKey: category.key,
        isActive: true,
      });
    }
  }

  return seeds;
};

const run = async (): Promise<void> => {
  dotenv.config();

  if (process.env.NODE_ENV?.toLowerCase() === "production") {
    throw new Error("Crop seeding is disabled in production.");
  }

  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error("MONGODB_URI is required to seed development crops.");
  }
  if (getUriDatabaseName(uri) !== SEED_DATABASE) {
    throw new Error(`MONGODB_URI must target exactly ${SEED_DATABASE}.`);
  }

  await mongoose.connect(uri, { autoIndex: false });
  const { db } = getMongoConnection();
  if (db.databaseName !== SEED_DATABASE) {
    throw new Error(`Connected database must be exactly ${SEED_DATABASE}.`);
  }

  const categories = selectIntendedCategories(await listCategoryEntries());
  await Crop.createIndexes();
  const seeds = makeSeedPlan(categories);
  let inserted = 0;
  for (const seed of seeds) {
    const result = await Crop.updateOne(
      { name: seed.name },
      { $setOnInsert: seed },
      { upsert: true },
    )
      .collation({ locale: "en", strength: 2 });
    inserted += result.upsertedCount;
  }

  console.info(
    `Crop seed complete for ${db.databaseName}: inserted ${inserted} of ${seeds.length} sample crops; existing records were preserved.`,
  );
};

const entrypoint = process.argv[1];
const isEntrypoint =
  entrypoint &&
  pathToFileURL(resolve(entrypoint)).href.toLowerCase() ===
    import.meta.url.toLowerCase();

if (isEntrypoint) {
  try {
    await run();
  } catch (error) {
    console.error("Crop seed failed:", error);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}
