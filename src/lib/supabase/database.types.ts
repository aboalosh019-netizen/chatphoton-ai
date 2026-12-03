export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type StoredAttachmentJson = {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: "image" | "document" | "code";
  storagePath?: string;
  textExcerpt?: string;
};

export type StoredToolInvocationJson = {
  callId: string;
  toolName: string;
  args: { [key: string]: Json | undefined };
  status: "running" | "success" | "error";
  summary?: string;
  durationMs?: number;
};

export type StoredCitationJson = {
  title: string;
  url: string;
  domain?: string;
};

export type StoredMessageMetadataJson = {
  toolInvocations?: StoredToolInvocationJson[];
  citations?: StoredCitationJson[];
  searchQueries?: string[];
};

export type ConsumeDailyQuotaRpcResult = {
  allowed: boolean;
  used: number;
  remaining: number;
  limit: number;
  usage_date: string;
  reset_at: string;
  cap_period?: "daily" | "cycle_30d";
  cycle_used?: number;
  cycle_limit?: number;
};

export type RedeemProCodeRpcResult =
  | {
      ok: true;
      plan: "pro";
      duration_days: number;
      pro_expires_at: string;
    }
  | {
      ok: false;
      error:
        | "INVALID_CODE"
        | "EXPIRED_CODE"
        | "ALREADY_REDEEMED"
        | "CODE_EXHAUSTED";
    };

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          display_name: string | null;
          avatar_url: string | null;
          canonical_email: string | null;
          plan: "free" | "pro";
          pro_expires_at: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          display_name?: string | null;
          avatar_url?: string | null;
          canonical_email?: string | null;
          plan?: "free" | "pro";
          pro_expires_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string | null;
          avatar_url?: string | null;
          canonical_email?: string | null;
          plan?: "free" | "pro";
          pro_expires_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      conversations: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          model: string;
          pinned: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          model?: string;
          pinned?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          title?: string;
          model?: string;
          pinned?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          id: string;
          conversation_id: string;
          user_id: string;
          role: "user" | "assistant" | "system";
          content: string;
          attachments: Json;
          metadata?: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          conversation_id: string;
          user_id: string;
          role: "user" | "assistant" | "system";
          content?: string;
          attachments?: Json;
          metadata?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          conversation_id?: string;
          user_id?: string;
          role?: "user" | "assistant" | "system";
          content?: string;
          attachments?: Json;
          metadata?: Json;
          created_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
        ];
      };
      user_preferences: {
        Row: {
          id: string;
          user_id: string;
          theme: "dark" | "light" | "system";
          default_model: string;
          language: "en" | "ar";
          system_instruction: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          theme?: "dark" | "light" | "system";
          default_model?: string;
          language?: "en" | "ar";
          system_instruction?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          theme?: "dark" | "light" | "system";
          default_model?: string;
          language?: "en" | "ar";
          system_instruction?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      daily_usage: {
        Row: {
          user_id: string;
          usage_date: string;
          messages_used: number;
          pro_model_messages_used: number;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          usage_date?: string;
          messages_used?: number;
          pro_model_messages_used?: number;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          usage_date?: string;
          messages_used?: number;
          pro_model_messages_used?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      redeem_codes: {
        Row: {
          id: string;
          code: string;
          duration_days: number;
          max_uses: number;
          uses_count: number;
          is_active: boolean;
          expires_at: string | null;
          created_by: string | null;
          created_at: string;
          note: string | null;
        };
        Insert: {
          id?: string;
          code: string;
          duration_days: number;
          max_uses?: number;
          uses_count?: number;
          is_active?: boolean;
          expires_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          note?: string | null;
        };
        Update: {
          id?: string;
          code?: string;
          duration_days?: number;
          max_uses?: number;
          uses_count?: number;
          is_active?: boolean;
          expires_at?: string | null;
          created_by?: string | null;
          created_at?: string;
          note?: string | null;
        };
        Relationships: [];
      };
      redeem_redemptions: {
        Row: {
          id: string;
          code_id: string;
          user_id: string;
          redeemed_at: string;
        };
        Insert: {
          id?: string;
          code_id: string;
          user_id: string;
          redeemed_at?: string;
        };
        Update: {
          id?: string;
          code_id?: string;
          user_id?: string;
          redeemed_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "redeem_redemptions_code_id_fkey";
            columns: ["code_id"];
            isOneToOne: false;
            referencedRelation: "redeem_codes";
            referencedColumns: ["id"];
          },
        ];
      };
      active_chat_streams: {
        Row: {
          user_id: string;
          lock_token: string;
          acquired_at: string;
          updated_at: string;
          expires_at: string;
        };
        Insert: {
          user_id: string;
          lock_token: string;
          acquired_at?: string;
          updated_at?: string;
          expires_at: string;
        };
        Update: {
          user_id?: string;
          lock_token?: string;
          acquired_at?: string;
          updated_at?: string;
          expires_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      consume_daily_quota: {
        Args: {
          p_user_id: string;
          p_is_pro_model: boolean;
          p_limit: number;
        };
        Returns: Json;
      };
      redeem_pro_code: {
        Args: {
          p_user_id: string;
          p_code: string;
        };
        Returns: Json;
      };
      acquire_chat_stream_lock: {
        Args: {
          p_user_id: string;
          p_lock_token: string;
          p_ttl_seconds?: number;
        };
        Returns: Json;
      };
      refresh_chat_stream_lock: {
        Args: {
          p_user_id: string;
          p_lock_token: string;
          p_ttl_seconds?: number;
        };
        Returns: Json;
      };
      release_chat_stream_lock: {
        Args: {
          p_user_id: string;
          p_lock_token: string;
        };
        Returns: Json;
      };
      canonicalize_email: {
        Args: {
          p_email: string;
        };
        Returns: string | null;
      };
      check_canonical_email_conflict: {
        Args: {
          p_email: string;
          p_exclude_user_id?: string | null;
        };
        Returns: Json;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];
export type ConversationRow =
  Database["public"]["Tables"]["conversations"]["Row"];
export type MessageRow = Database["public"]["Tables"]["messages"]["Row"];
export type UserPreferencesRow =
  Database["public"]["Tables"]["user_preferences"]["Row"];
export type DailyUsageRow = Database["public"]["Tables"]["daily_usage"]["Row"];
export type RedeemCodeRow = Database["public"]["Tables"]["redeem_codes"]["Row"];
export type RedeemRedemptionRow =
  Database["public"]["Tables"]["redeem_redemptions"]["Row"];
