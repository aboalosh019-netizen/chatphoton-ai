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
  /** UI-only structured payload (e.g. connector proposal card); never model output. */
  data?: { [key: string]: Json | undefined };
  errorCode?: string;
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

export type StoredConnectorProposalFileJson = {
  path: string;
  action: "create" | "update" | "delete";
  content?: string;
  diffPreview: string;
};

export type ConsumeDailyQuotaRpcResult = {
  allowed: boolean;
  used: number;
  reserved?: number;
  remaining: number;
  limit: number;
  usage_date: string;
  reset_at: string;
  cap_period?: "daily" | "cycle_30d";
  cycle_used?: number;
  cycle_reserved?: number;
  cycle_limit?: number;
  rpc_failed?: boolean;
};

export type QuotaReservationStatus =
  | "reserved"
  | "committed"
  | "released"
  | "expired";

export type ReserveDailyQuotaErrorCode =
  | "ATTEMPT_TOKEN_MISMATCH"
  | "BUCKET_MISMATCH"
  | "ALREADY_COMMITTED"
  | "RESERVATION_CLOSED"
  | "QUOTA_EXCEEDED";

export type ReserveDailyQuotaRpcResult = {
  allowed: boolean;
  status: QuotaReservationStatus | "denied";
  replayed: boolean;
  error: ReserveDailyQuotaErrorCode | null;
  reservation_id: string | null;
  idempotency_key: string;
  expires_at: string | null;
  used: number;
  reserved: number;
  remaining: number;
  limit: number;
  cap_period: "daily" | "cycle_30d";
  cycle_used: number;
  cycle_reserved: number;
  cycle_limit: number;
  usage_date: string;
  reset_at: string;
  rpc_failed?: boolean;
};

export type CommitQuotaReservationErrorCode =
  | "NOT_FOUND"
  | "ATTEMPT_TOKEN_MISMATCH"
  | "RESERVATION_RELEASED"
  | "RESERVATION_EXPIRED";

export type CommitQuotaReservationRpcResult = {
  ok: boolean;
  status:
    | "committed"
    | "not_found"
    | "token_mismatch"
    | "released"
    | "expired";
  already_committed: boolean;
  error: CommitQuotaReservationErrorCode | null;
  reservation_id: string | null;
  idempotency_key: string;
  usage_date: string | null;
  used: number | null;
  committed_at: string | null;
  rpc_failed?: boolean;
};

export type ReleaseQuotaReservationErrorCode =
  | "NOT_FOUND"
  | "ATTEMPT_TOKEN_MISMATCH"
  | "ALREADY_COMMITTED";

export type ReleaseQuotaReservationRpcResult = {
  ok: boolean;
  status:
    | "released"
    | "expired"
    | "not_found"
    | "token_mismatch"
    | "committed";
  already_closed: boolean;
  error: ReleaseQuotaReservationErrorCode | null;
  reservation_id: string | null;
  idempotency_key: string;
  usage_date: string | null;
  resolved_at: string | null;
  rpc_failed?: boolean;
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
          plan: "free" | "pro";
          pro_expires_at: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          display_name?: string | null;
          avatar_url?: string | null;
          plan?: "free" | "pro";
          pro_expires_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          display_name?: string | null;
          avatar_url?: string | null;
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
      quota_reservations: {
        Row: {
          id: string;
          user_id: string;
          idempotency_key: string;
          attempt_token_hash: string;
          is_pro_model: boolean;
          usage_date: string;
          status: QuotaReservationStatus;
          reserved_at: string;
          expires_at: string;
          committed_at: string | null;
          released_at: string | null;
          expired_at: string | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          idempotency_key: string;
          attempt_token_hash: string;
          is_pro_model: boolean;
          usage_date: string;
          status?: QuotaReservationStatus;
          reserved_at?: string;
          expires_at: string;
          committed_at?: string | null;
          released_at?: string | null;
          expired_at?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          idempotency_key?: string;
          attempt_token_hash?: string;
          is_pro_model?: boolean;
          usage_date?: string;
          status?: QuotaReservationStatus;
          reserved_at?: string;
          expires_at?: string;
          committed_at?: string | null;
          released_at?: string | null;
          expired_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      studio_projects: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          model: string;
          latest_version_number: number;
          session_number: number;
          active_conversation_id: string | null;
          timeline_json: Json;
          idempotency_key: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          model: string;
          latest_version_number?: number;
          session_number?: number;
          active_conversation_id?: string | null;
          timeline_json?: Json;
          idempotency_key?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          title?: string;
          model?: string;
          session_number?: number;
          active_conversation_id?: string | null;
          timeline_json?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      studio_project_versions: {
        Row: {
          id: string;
          project_id: string;
          user_id: string;
          version_number: number;
          prompt_summary: string;
          code: string;
          line_count: number;
          session_number: number;
          timeline_json: Json;
          idempotency_key: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          user_id: string;
          version_number: number;
          prompt_summary: string;
          code: string;
          line_count: number;
          session_number?: number;
          timeline_json?: Json;
          idempotency_key: string;
          created_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      user_connectors: {
        Row: {
          id: string;
          user_id: string;
          provider: "github";
          auth_type: "pat" | "oauth";
          account_login: string;
          account_avatar_url: string | null;
          encrypted_token: string;
          token_iv: string;
          token_auth_tag: string;
          key_version: number;
          scopes: string[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          provider: "github";
          auth_type?: "pat" | "oauth";
          account_login: string;
          account_avatar_url?: string | null;
          encrypted_token: string;
          token_iv: string;
          token_auth_tag: string;
          key_version?: number;
          scopes?: string[];
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          auth_type?: "pat" | "oauth";
          account_login?: string;
          account_avatar_url?: string | null;
          encrypted_token?: string;
          token_iv?: string;
          token_auth_tag?: string;
          key_version?: number;
          scopes?: string[];
          updated_at?: string;
        };
        Relationships: [];
      };
      telegram_connections: {
        Row: {
          user_id: string;
          telegram_user_id: number;
          telegram_name: string;
          business_connection_id: string | null;
          can_reply: boolean;
          enabled: boolean;
          tone: "friendly" | "professional" | "brief";
          instructions: string;
          show_notice: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          telegram_user_id: number;
          telegram_name: string;
          business_connection_id?: string | null;
          can_reply?: boolean;
          enabled?: boolean;
          tone?: "friendly" | "professional" | "brief";
          instructions?: string;
          show_notice?: boolean;
        };
        Update: {
          telegram_name?: string;
          business_connection_id?: string | null;
          can_reply?: boolean;
          enabled?: boolean;
          tone?: "friendly" | "professional" | "brief";
          instructions?: string;
          show_notice?: boolean;
        };
        Relationships: [];
      };
      telegram_link_codes: {
        Row: { user_id: string; code_hash: string; expires_at: string };
        Insert: { user_id: string; code_hash: string; expires_at: string };
        Update: { code_hash?: string; expires_at?: string };
        Relationships: [];
      };
      telegram_messages: {
        Row: {
          user_id: string;
          chat_id: number;
          message_id: number;
          sender: "contact" | "owner" | "assistant";
          content: string;
          created_at: string;
        };
        Insert: {
          user_id: string;
          chat_id: number;
          message_id: number;
          sender: "contact" | "owner" | "assistant";
          content: string;
          created_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      connector_edit_proposals: {
        Row: {
          id: string;
          user_id: string;
          provider: "github";
          owner: string;
          repo: string;
          base_branch: string;
          base_sha: string;
          target_branch: string;
          title: string;
          description: string;
          files_json: Json;
          status: "pending" | "applying" | "applied" | "rejected" | "failed";
          idempotency_key: string;
          pr_number: number | null;
          pr_url: string | null;
          commit_sha: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          provider: "github";
          owner: string;
          repo: string;
          base_branch: string;
          base_sha: string;
          target_branch: string;
          title: string;
          description?: string;
          files_json: Json;
          status?: "pending" | "applying" | "applied" | "rejected" | "failed";
          idempotency_key: string;
          pr_number?: number | null;
          pr_url?: string | null;
          commit_sha?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          target_branch?: string;
          title?: string;
          description?: string;
          files_json?: Json;
          status?: "pending" | "applying" | "applied" | "rejected" | "failed";
          pr_number?: number | null;
          pr_url?: string | null;
          commit_sha?: string | null;
          updated_at?: string;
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
          p_now?: string | null;
        };
        Returns: Json;
      };
      reserve_daily_quota: {
        Args: {
          p_user_id: string;
          p_is_pro_model: boolean;
          p_limit: number;
          p_idempotency_key: string;
          p_attempt_token: string;
          p_ttl_seconds?: number;
          p_now?: string | null;
        };
        Returns: Json;
      };
      commit_quota_reservation: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_attempt_token: string;
          p_now?: string | null;
        };
        Returns: Json;
      };
      release_quota_reservation: {
        Args: {
          p_user_id: string;
          p_idempotency_key: string;
          p_attempt_token: string;
          p_now?: string | null;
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
      create_studio_project: {
        Args: {
          p_title: string;
          p_model: string;
          p_idempotency_key: string;
          p_active_conversation_id?: string | null;
          p_session_number?: number;
          p_timeline?: Json;
          p_version?: Json | null;
        };
        Returns: Json;
      };
      append_studio_project_version: {
        Args: {
          p_project_id: string;
          p_idempotency_key: string;
          p_prompt_summary: string;
          p_code: string;
          p_line_count: number;
          p_session_number: number;
          p_timeline?: Json;
          p_active_conversation_id?: string | null;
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
export type QuotaReservationRow =
  Database["public"]["Tables"]["quota_reservations"]["Row"];
export type StudioProjectRow =
  Database["public"]["Tables"]["studio_projects"]["Row"];
export type StudioProjectVersionRow =
  Database["public"]["Tables"]["studio_project_versions"]["Row"];
export type UserConnectorRow =
  Database["public"]["Tables"]["user_connectors"]["Row"];
export type ConnectorEditProposalRow =
  Database["public"]["Tables"]["connector_edit_proposals"]["Row"];
export type TelegramConnectionRow =
  Database["public"]["Tables"]["telegram_connections"]["Row"];
