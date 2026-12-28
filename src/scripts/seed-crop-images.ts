import dotenv from "dotenv";
import mongoose from "mongoose";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { getMongoConnection } from "../config/db.js";
import { Crop } from "../modules/crops/crop.model.js";

const SEED_DATABASE = "krishihaat_auth_test";
const MAX_IMAGE_URL_LENGTH = 2048;

export type CropImageSeed = {
  name: string;
  category: string;
  image: string;
};

export const CROP_IMAGE_SEEDS: readonly CropImageSeed[] = [
  {
    name: "Tomato",
    category: "Vegetables",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/89/Tomato_je.jpg/330px-Tomato_je.jpg",
  },
  {
    name: "Eggplant",
    category: "Vegetables",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/76/Solanum_melongena_24_08_2012_%281%29.JPG/330px-Solanum_melongena_24_08_2012_%281%29.JPG",
  },
  {
    name: "Mango",
    category: "Fruits",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/74/Mangos_-_single_and_halved.jpg/330px-Mangos_-_single_and_halved.jpg",
  },
  {
    name: "Guava",
    category: "Fruits",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/88/Guava_pink_fruit.jpg/330px-Guava_pink_fruit.jpg",
  },
  {
    name: "Aman Rice",
    category: "Rice & Cereals",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0a/20201102.Hengnan.Hybrid_rice_Sanyou-1.6.jpg/330px-20201102.Hengnan.Hybrid_rice_Sanyou-1.6.jpg",
  },
  {
    name: "Maize",
    category: "Rice & Cereals",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e3/Zea_mays_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-283.jpg/330px-Zea_mays_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-283.jpg",
  },
  {
    name: "Lentil",
    category: "Pulses",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/da/3_types_of_lentil.jpg/330px-3_types_of_lentil.jpg",
  },
  {
    name: "Mung Bean",
    category: "Pulses",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/86/Mung_beans_%28Vigna_radiata%29.jpg/330px-Mung_beans_%28Vigna_radiata%29.jpg",
  },
  {
    name: "Turmeric",
    category: "Spices",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Turmeric_inflorescence.jpg/330px-Turmeric_inflorescence.jpg",
  },
  {
    name: "Chili Pepper",
    category: "Spices",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/50/Madame_Jeanette_and_other_chillies.jpg/330px-Madame_Jeanette_and_other_chillies.jpg",
  },
  {
    name: "Mustard",
    category: "Oilseeds",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/ff/Mustard_plant_flower.jpg/330px-Mustard_plant_flower.jpg",
  },
  {
    name: "Sesame",
    category: "Oilseeds",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/70/Sesamum_indicum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-129.jpg/330px-Sesamum_indicum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-129.jpg",
  },
  {
    name: "Marigold",
    category: "Flowers",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b0/Tagetes_erecta_chendumalli_chedi.jpg/330px-Tagetes_erecta_chendumalli_chedi.jpg",
  },
  {
    name: "Rose",
    category: "Flowers",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e6/Rosa_rubiginosa_1.jpg/330px-Rosa_rubiginosa_1.jpg",
  },
  {
    name: "Jute",
    category: "Other Crops",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/84/Jute_-_Kolkata_2003-10-31_00538.JPG/330px-Jute_-_Kolkata_2003-10-31_00538.JPG",
  },
  {
    name: "Sugarcane",
    category: "Other Crops",
    image:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/7/74/Saccharum_officinarum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-125.jpg/330px-Saccharum_officinarum_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-125.jpg",
  },
];

type MissingImageFilter = {
  name: string;
  category: string;
  image: { $exists: false };
};

export const makeMissingImageFilter = (
  seed: CropImageSeed,
): MissingImageFilter => ({
  name: seed.name,
  category: seed.category,
  image: { $exists: false },
});

export const validateCropImageSeeds = (
  seeds: readonly CropImageSeed[],
): void => {
  const seenNames = new Set<string>();

  for (const seed of seeds) {
    if (seenNames.has(seed.name)) {
      throw new Error(`Duplicate crop image target "${seed.name}".`);
    }
    seenNames.add(seed.name);

    let url: URL;
    try {
      url = new URL(seed.image);
    } catch {
      throw new Error(`Invalid image URL for "${seed.name}".`);
    }

    if (
      url.protocol !== "https:" ||
      url.hostname !== "thumb.wikimedia.org" ||
      seed.image.length > MAX_IMAGE_URL_LENGTH
    ) {
      throw new Error(`Unsafe image URL for "${seed.name}".`);
    }
  }
};

export const getUriDatabaseName = (uri: string): string => {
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

export const assertConnectedSeedDatabase = (databaseName: string): void => {
  if (databaseName !== SEED_DATABASE) {
    throw new Error(`Connected database must be exactly ${SEED_DATABASE}.`);
  }
};

export const validateImageSeedTarget = (
  nodeEnv: string | undefined,
  mongoUri: string | undefined,
): string => {
  if (nodeEnv?.toLowerCase() === "production") {
    throw new Error("Crop image seeding is disabled in production.");
  }

  const uri = mongoUri?.trim();
  if (!uri) {
    throw new Error("MONGODB_URI is required to seed development crop images.");
  }

  if (getUriDatabaseName(uri) !== SEED_DATABASE) {
    throw new Error(`MONGODB_URI must target exactly ${SEED_DATABASE}.`);
  }

  return uri;
};

const run = async (): Promise<void> => {
  dotenv.config();
  validateCropImageSeeds(CROP_IMAGE_SEEDS);
  const uri = validateImageSeedTarget(
    process.env.NODE_ENV,
    process.env.MONGODB_URI,
  );

  await mongoose.connect(uri, { autoIndex: false });
  const { db } = getMongoConnection();
  assertConnectedSeedDatabase(db.databaseName);

  let updated = 0;
  for (const seed of CROP_IMAGE_SEEDS) {
    const result = await Crop.updateOne(
      makeMissingImageFilter(seed),
      { $set: { image: seed.image } },
    ).collation({ locale: "en", strength: 2 });
    updated += result.modifiedCount;
  }

  console.info(
    `Crop image seed complete for ${db.databaseName}: added images to ${updated} of ${CROP_IMAGE_SEEDS.length} targeted crops; existing images and all other fields were preserved.`,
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
    console.error("Crop image seed failed:", error);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  }
}
