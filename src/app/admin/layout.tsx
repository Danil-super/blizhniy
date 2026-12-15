import {headers} from "next/headers";
import {redirect} from "next/navigation";
import {readAccountSessionToken} from "@/lib/account-cookie";
import {withAdminTransaction, AdminAccessError} from "@/lib/admin-authorization";
import {readProductionAuthConfig} from "@/lib/production-auth-config";
import {getProductionAccountDatabase} from "@/lib/production-auth-runtime";
import {AdminSessionBoundary} from "@/components/auth/AdminAuthGate";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Layout({ children }: { children: ReactNode }) {
  if (process.env.BLIZHNIY_AUTH_MODE !== "postgres") return children;

  const token = readAccountSessionToken({headers: await headers()});
  if (!token) redirect("/auth");

  try {
    const config = readProductionAuthConfig();
    if (!config) throw new Error("Missing auth configuration");
    const {db} = await getProductionAccountDatabase(config);
    await withAdminTransaction(db, token, async () => true);
  } catch (error) {
    if (error instanceof AdminAccessError) redirect("/cabinet");
    throw error;
  }
  return <AdminSessionBoundary>{children}</AdminSessionBoundary>;
}
