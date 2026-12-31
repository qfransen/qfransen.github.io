import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const schemaPath = path.join(repoRoot, "public/cookbook/recipe.schema.json");
const recipesDir = path.join(repoRoot, "src/data/cookbook/recipes");
const publicDir = path.join(repoRoot, "public");

const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8"));
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const validateSchema = ajv.compile(schema);

interface TimeRange {
  min: number;
  max: number;
}

interface RecipeLike {
  recipeId?: number;
  time?: Record<string, number | TimeRange>;
  image?: {
    full?: string;
    thumbnail?: string;
    alt?: string;
  };
}

function getTimeRangeErrors(recipe: RecipeLike): string[] {
  if (!recipe.time || typeof recipe.time !== "object") {
    return [];
  }

  const errors: string[] = [];
  for (const [field, value] of Object.entries(recipe.time)) {
    if (value && typeof value === "object" && value.min > value.max) {
      errors.push(
        `time.${field}: min (${value.min}) exceeds max (${value.max})`,
      );
    }
  }
  return errors;
}

function getMissingImageErrors(recipe: RecipeLike): string[] {
  if (!recipe.image || typeof recipe.image !== "object") {
    return [];
  }

  const errors: string[] = [];
  for (const field of ["full", "thumbnail"] as const) {
    const imgPath = recipe.image[field];
    if (typeof imgPath !== "string" || /^https?:\/\//i.test(imgPath)) {
      continue;
    }

    const cleanPath = imgPath.split(/[?#]/)[0];
    const absolutePath = path.join(publicDir, cleanPath.replace(/^\/+/, ""));
    if (!fs.existsSync(absolutePath)) {
      errors.push(`image.${field}: file not found at ${imgPath}`);
    }
  }
  return errors;
}

function getRecipeFiles(): string[] {
  if (!fs.existsSync(recipesDir)) {
    return [];
  }
  return fs
    .readdirSync(recipesDir)
    .filter((file) => file.endsWith(".json"))
    .sort();
}

function makeValidRecipe(overrides: Record<string, unknown> = {}) {
  return {
    $schema: "https://qfransen.github.io/cookbook/recipe.schema.json",
    recipeId: 1,
    recipeTitle: "Chocolate Chip Cookies",
    servings: 24,
    time: {
      totalTime: { min: 25, max: 35 },
      prepTime: 15,
      cookTime: 12,
    },
    ingredients: ["2 cups flour", "1 cup chocolate chips"],
    instructions: ["Mix ingredients.", "Bake at 350F for 12 minutes."],
    ...overrides,
  };
}

describe("Recipe JSON schema", () => {
  it("accepts a valid recipe with $schema and time range", () => {
    const valid = validateSchema(makeValidRecipe());
    expect(valid, ajv.errorsText(validateSchema.errors)).toBe(true);
  });

  it("accepts string servings values", () => {
    const valid = validateSchema(makeValidRecipe({ servings: "4-6" }));
    expect(valid, ajv.errorsText(validateSchema.errors)).toBe(true);
  });

  it("rejects unknown top-level and nested properties", () => {
    expect(validateSchema(makeValidRecipe({ ingrediants: [] }))).toBe(false);
    expect(
      validateSchema(
        makeValidRecipe({ time: { totalTime: 20, extraField: 5 } }),
      ),
    ).toBe(false);
    expect(
      validateSchema(
        makeValidRecipe({ image: { full: "/images/a.png", extra: true } }),
      ),
    ).toBe(false);
  });

  it("rejects invalid servings values", () => {
    expect(validateSchema(makeValidRecipe({ servings: 0 }))).toBe(false);
    expect(validateSchema(makeValidRecipe({ servings: -2 }))).toBe(false);
    expect(validateSchema(makeValidRecipe({ servings: "" }))).toBe(false);
    expect(validateSchema(makeValidRecipe({ servings: true }))).toBe(false);
  });

  it("requires both min and max on time range objects", () => {
    expect(
      validateSchema(makeValidRecipe({ time: { totalTime: { min: 10 } } })),
    ).toBe(false);
    expect(
      validateSchema(makeValidRecipe({ time: { totalTime: { max: 20 } } })),
    ).toBe(false);
    expect(
      validateSchema(
        makeValidRecipe({
          time: { totalTime: { min: 10, max: 20, unit: "m" } },
        }),
      ),
    ).toBe(false);
  });

  it("rejects empty ingredients, instructions, and blank items", () => {
    expect(validateSchema(makeValidRecipe({ ingredients: [] }))).toBe(false);
    expect(validateSchema(makeValidRecipe({ ingredients: [""] }))).toBe(false);
    expect(validateSchema(makeValidRecipe({ instructions: [] }))).toBe(false);
    expect(validateSchema(makeValidRecipe({ instructions: [""] }))).toBe(false);
  });

  it("rejects malformed image uri-reference values", () => {
    expect(
      validateSchema(
        makeValidRecipe({ image: { full: "/images/has space.png" } }),
      ),
    ).toBe(false);
  });

  it("flags time ranges where min exceeds max", () => {
    const errors = getTimeRangeErrors(
      makeValidRecipe({ time: { totalTime: { min: 40, max: 20 } } }),
    );
    expect(errors).toEqual(["time.totalTime: min (40) exceeds max (20)"]);
  });

  it("flags missing local image files and ignores external URLs", () => {
    const errors = getMissingImageErrors({
      image: {
        full: "/images/cookbook/does-not-exist.png",
        thumbnail: "https://example.com/cookie.png",
      },
    });
    expect(errors).toEqual([
      "image.full: file not found at /images/cookbook/does-not-exist.png",
    ]);
  });
});

describe("Cookbook recipe files", () => {
  const recipeFiles = getRecipeFiles();

  if (recipeFiles.length === 0) {
    it("has no recipe JSON files to validate yet", () => {
      expect(recipeFiles).toEqual([]);
    });
  } else {
    it.each(recipeFiles)("validates %s", (filename) => {
      const fullPath = path.join(recipesDir, filename);
      const raw = fs.readFileSync(fullPath, "utf8");
      const recipe = JSON.parse(raw) as RecipeLike;

      const isValid = validateSchema(recipe);
      expect(
        isValid,
        `${filename}: ${ajv.errorsText(validateSchema.errors)}`,
      ).toBe(true);
      expect(getTimeRangeErrors(recipe), filename).toEqual([]);
      expect(getMissingImageErrors(recipe), filename).toEqual([]);
    });

    it("has unique recipeId values across all recipes", () => {
      const seenIds = new Map<number, string>();
      const duplicates: string[] = [];

      for (const filename of recipeFiles) {
        const recipe = JSON.parse(
          fs.readFileSync(path.join(recipesDir, filename), "utf8"),
        ) as RecipeLike;

        if (typeof recipe.recipeId !== "number") {
          continue;
        }

        const existing = seenIds.get(recipe.recipeId);
        if (existing) {
          duplicates.push(
            `recipeId ${recipe.recipeId} duplicated in ${existing} and ${filename}`,
          );
        } else {
          seenIds.set(recipe.recipeId, filename);
        }
      }

      expect(duplicates).toEqual([]);
    });
  }
});
