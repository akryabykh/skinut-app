// Database types for Supabase. Keep in sync with supabase/migrations/*.
// Written by hand (not generated) — when adding a column, update Row + Insert + Update.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          email: string;
          display_name: string | null;
          avatar_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          display_name?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          display_name?: string | null;
          avatar_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      app_projects: {
        Row: {
          id: string;
          owner_id: string | null;
          name: string;
          payload: Json;
          share_token: string | null;
          edit_token: string | null;
          expires_at: string | null;
          primary_currency: string;
          secondary_currency: string | null;
          manual_rate: number | null;
          starts_on: string | null;
          ends_on: string | null;
          status: "active" | "settling" | "archived";
          live_token: string;
          last_actor_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id?: string | null;
          name?: string;
          payload?: Json;
          share_token?: string | null;
          edit_token?: string | null;
          expires_at?: string | null;
          primary_currency?: string;
          secondary_currency?: string | null;
          manual_rate?: number | null;
          starts_on?: string | null;
          ends_on?: string | null;
          status?: "active" | "settling" | "archived";
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string | null;
          name?: string;
          payload?: Json;
          share_token?: string | null;
          edit_token?: string | null;
          expires_at?: string | null;
          primary_currency?: string;
          secondary_currency?: string | null;
          manual_rate?: number | null;
          starts_on?: string | null;
          ends_on?: string | null;
          status?: "active" | "settling" | "archived";
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      project_members: {
        Row: {
          project_id: string;
          user_id: string;
          role: "owner" | "editor" | "viewer";
          created_at: string;
        };
        Insert: {
          project_id: string;
          user_id: string;
          role: "owner" | "editor" | "viewer";
          created_at?: string;
        };
        Update: {
          project_id?: string;
          user_id?: string;
          role?: "owner" | "editor" | "viewer";
          created_at?: string;
        };
        Relationships: [];
      };
      exchange_rates_cache: {
        Row: {
          base: string;
          target: string;
          rate: number;
          fetched_at: string;
        };
        Insert: {
          base: string;
          target: string;
          rate: number;
          fetched_at?: string;
        };
        Update: {
          base?: string;
          target?: string;
          rate?: number;
          fetched_at?: string;
        };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      create_project_copy: { Args: { p_name: string; p_payload: Json; p_primary: string; p_secondary: string | null; p_rate: number | null }; Returns: Json };
      get_project_snapshot: { Args: { p_project_id?: string | null; p_token?: string | null }; Returns: Json };
      get_project_index: { Args: Record<string, never>; Returns: Json };
      get_project_links: { Args: { p_project_id: string }; Returns: { edit_token: string | null; share_token: string | null }[] };
      set_project_pin: { Args: { p_project_id: string; p_pinned: boolean }; Returns: undefined };
      is_project_member: {
        Args: { p_project_id: string; p_user_id: string };
        Returns: boolean;
      };
      has_project_role: {
        Args: {
          p_project_id: string;
          p_user_id: string;
          p_min_role: "owner" | "editor" | "viewer";
        };
        Returns: boolean;
      };
      find_user_id_by_email: {
        Args: { p_email: string };
        Returns: string | null;
      };
      transfer_project_ownership: {
        Args: { p_project_id: string; p_to_user_id: string };
        Returns: undefined;
      };
      create_app_project: {
        Args: {
          p_name?: string;
          p_primary_currency?: string;
          p_secondary_currency?: string | null;
        };
        Returns: string;
      };
      get_public_project_summary: {
        Args: { p_token: string };
        Returns: {
          name: string;
          payload: Json;
          primary_currency: string;
          secondary_currency: string | null;
          updated_at: string;
        }[];
      };
      upsert_exchange_rate: {
        Args: { p_base: string; p_target: string; p_rate: number };
        Returns: undefined;
      };
      // Block 14: anonymous projects + edit-by-link + 30d TTL.
      create_anon_project: {
        Args: {
          p_name?: string | null;
          p_primary_currency?: string;
          p_secondary_currency?: string | null;
        };
        Returns: string;
      };
      get_anon_project: {
        Args: { p_token: string };
        Returns: {
          id: string;
          name: string;
          payload: Json;
          primary_currency: string;
          secondary_currency: string | null;
          manual_rate: number | null;
          share_token: string | null;
          expires_at: string | null;
          owner_id: string | null;
          updated_at: string;
        }[];
      };
      save_anon_project: {
        Args: { p_token: string; p_payload: Json; p_expected_updated_at: string; p_name?: string | null };
        Returns: { updated_at: string; expires_at: string | null }[];
      };
      update_anon_project: {
        Args: { p_token: string; p_payload: Json; p_name?: string | null };
        Returns: string;
      };
      claim_anon_project: {
        Args: { p_token: string };
        Returns: string;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
