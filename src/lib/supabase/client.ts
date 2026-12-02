"use client";
import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";

/** Browser client. Every request it makes is subject to Row Level Security. */
export const supabase = () => createBrowserClient(SUPABASE_URL, SUPABASE_KEY);
