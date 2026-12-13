import { headers } from "next/headers";
import { selectedListingCity } from "./data";

export async function readListingCity() {
  return selectedListingCity((await headers()).get("cookie") ?? "");
}
