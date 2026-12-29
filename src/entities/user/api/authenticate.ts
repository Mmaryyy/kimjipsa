import type { SupabaseClient, User } from "@supabase/supabase-js";
import { z } from "zod";
import { ApiError, type Database } from "@/shared/api";
import { currentTermsVersion } from "@/shared/config";
import type { FamilyRole } from "@/entities/family/@x/user";
import { providers, type LoginProvider } from "../model/providers.constants";

export function assertIdentityPolicy(user: User) {
  if (
    user.identities?.length !== 1 ||
    !z.enum(providers).safeParse(user.identities[0].provider).success ||
    (user.identities[0].provider === "kakao" && Boolean(user.email))
  ) {
    throw new ApiError(
      "identity_policy_violation",
      "다른 로그인 수단으로 시도하거나 서비스 운영자에게 문의해 주세요",
      409,
    );
  }
}
export async function authenticateAccountClient(
  client: SupabaseClient<Database<FamilyRole, LoginProvider>>,
  {
    allowUnconsented = false,
    onDatabaseError,
  }: {
    allowUnconsented?: boolean;
    onDatabaseError?: (error: { message: string }) => void;
  } = {},
) {
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user)
    throw new ApiError("unauthorized", "로그인이 필요해요.", 401);
  assertIdentityPolicy(user);
  if (!allowUnconsented) {
    const { data, error } = await client
      .from("users")
      .select("terms_version")
      .eq("id", user.id)
      .maybeSingle();
    if (error) {
      onDatabaseError?.(error);
      throw new ApiError(
        "database_unavailable",
        "계정 상태를 확인하지 못했어요.",
        503,
      );
    }
    if (data?.terms_version !== currentTermsVersion)
      throw new ApiError(
        "consent_required",
        "변경된 약관에 동의해 주세요.",
        403,
      );
  }
  return { client, user };
}
