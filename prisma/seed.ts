import { PrismaClient } from "@prisma/client";
import { iterateTable } from "./functions/iterateTables";

import {
  amenities,
  booking,
  foodMenu,
  image,
  imageData,
  packageImage,
  packages,
  schedule,
  users,
} from "./data";
import {
  PrismaClientKnownRequestError,
  PrismaClientRustPanicError,
  PrismaClientUnknownRequestError,
  PrismaClientValidationError,
} from "@prisma/client/runtime/library";

import { exit } from "node:process";
import { ClearDb } from "./functions/utils";
import { seoSeedData } from "./data/dbSeo";
import { dbPackageSeo } from "./data/dbPackageSeo";

const db = new PrismaClient();

async function main() {
  console.log("Checking seed");
  if (!process.env.DATABASE_URL?.includes("localhost")) {
    console.error("You are are on production");
    process.exit();
  }
  const isDataPresent = await iterateTable({});

  if (isDataPresent) {
    console.error("There is Existing data Found on the database \n");
    const isDeleted = await ClearDb();
    if (!isDeleted) {
      // STOP, don't just complain. This used to log and fall through into the
      // seed below, so a failed truncate meant seeding ON TOP of the data it
      // had just failed to clear — duplicate packages, duplicate singletons,
      // and a console.error that reads like an abort but isn't.
      //
      // ClearDb swallows everything from TruncateTable in a try/catch and
      // returns false (prisma/functions/utils.ts), so `false` here covers both
      // "the user declined the prompt" and "the guard refused the target".
      // Neither is a state worth seeding into.
      console.error(
        "Refusing to seed: the existing data was not cleared.\n" +
          "Reset or migrate the database first (see `make db-migrate`).",
      );
      process.exit(1);
    }
  }
  const isData = await db.booking.findMany();
  console.log("Seeding Data");
  console.log("Is there data ?", isData);
  const data = await db.$transaction(async (tx) => {
    console.log("Opening Transaction...");
    try {
      // console.log("Inserting user...");

      // await tx.user.createMany({
      //   data: users,
      // });
      // console.log("Completed User \n");

      console.log("Inserting amenities...");
      await tx.amenities.createMany({
        data: amenities.map(({ id }) => ({ id })),
      });
      // The bullets are AmenityItem rows now, so each package's list can be
      // reordered and hidden per item from the admin dashboard.
      await tx.amenityItem.createMany({
        data: amenities.flatMap((amenity) =>
          amenity.description.map((label, index) => ({
            amenitiesId: amenity.id!,
            label,
            order: index,
            isVisible: true,
          })),
        ),
      });
      console.log("Completed amenities \n");

      console.log("Inserting foodMenu...");
      await tx.foodMenu.createMany({
        data: foodMenu,
      });
      console.log("Completed foodMenu \n");
      console.log("Inserting Seo...");

      await tx.seo.createMany({
        data: seoSeedData.map((item) => {
          return {
            canonicalUrl: item.canonicalUrl,
            description: item.description,
            metaRobots: item.metaRobots,
            ogDescription: item.ogDescription,
            ogImage: item.ogImage,
            ogTitle: item.ogTitle,
            title: item.title,
            keywords: item.keywords,
            id: item.id,
            structuredData: item.structuredData,
          };
        }),
      });

      console.log("Completed SEO \n");
      console.log("Inserting image...");

      await tx.image.createMany({
        data: await imageData,
      });
      console.log("Completed image \n");
      console.log("Inserting package...");

      await tx.package.createMany({
        data: packages,
      });
      console.log("Completed package \n");

      console.log("Inserting packageImage...");

      await tx.packageImage.createMany({
        data: packageImage,
      });
      await tx.packageSeo.createMany({
        data: dbPackageSeo,
      });
      console.log("Completed packageImage \n");

      console.log("Seeding completed!");
    } catch (error) {
      if (error instanceof PrismaClientValidationError) {
        console.log("Client validation Error");
        console.log("Issue:", error.message);
        return;
      }
      if (error instanceof PrismaClientUnknownRequestError) {
        console.log("Unknown client Request error");
        console.log(error.message);
        return;
      }
      if (error instanceof PrismaClientKnownRequestError) {
        console.log("Known client Request error");
        console.log(error.message);
        return;
      }
      if (error instanceof PrismaClientRustPanicError) {
        console.log("Prisma Engine Panic Error");
        console.log(error.message);
        return;
      }
      console.log(error);
      return false;
    }
    return true;
  });
  if (!data) {
    console.log("Data failed to load");
    process.exit();
  }
  console.log("Transaction Completed");
  console.log("Data Injected Successfully");
  process.exit();
}

main();
