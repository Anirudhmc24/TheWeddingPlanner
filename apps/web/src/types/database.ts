export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      access_requests: {
        Row: {
          decided_at: string | null
          decided_by: string | null
          decided_role: string | null
          email: string
          id: string
          org_id: string
          requested_at: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          decided_at?: string | null
          decided_by?: string | null
          decided_role?: string | null
          email: string
          id?: string
          org_id: string
          requested_at?: string
          status?: string
          user_id: string
        }
        Update: {
          decided_at?: string | null
          decided_by?: string | null
          decided_role?: string | null
          email?: string
          id?: string
          org_id?: string
          requested_at?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "access_requests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      announcement_push_dispatches: {
        Row: {
          announcement_id: string
          claimed_at: string
          claimed_by: string | null
          project_id: string
        }
        ComputedFields: never
        Insert: {
          announcement_id: string
          claimed_at?: string
          claimed_by?: string | null
          project_id: string
        }
        Update: {
          announcement_id?: string
          claimed_at?: string
          claimed_by?: string | null
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcement_push_dispatches_announcement_id_project_id_fkey"
            columns: ["announcement_id", "project_id"]
            isOneToOne: false
            referencedRelation: "announcements"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      announcements: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          event_id: string | null
          expires_at: string | null
          id: string
          kind: Database["public"]["Enums"]["announcement_kind"]
          project_id: string
          published_at: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          event_id?: string | null
          expires_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["announcement_kind"]
          project_id: string
          published_at?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          event_id?: string | null
          expires_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["announcement_kind"]
          project_id?: string
          published_at?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "announcements_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "announcements_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "announcements_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      app_config: {
        Row: {
          key: string
          updated_at: string
          value: string
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          value: string
        }
        Update: {
          key?: string
          updated_at?: string
          value?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          action: string
          actor: string | null
          at: string
          id: number
          new_data: Json | null
          old_data: Json | null
          org_id: string | null
          project_id: string | null
          row_id: string | null
          table_name: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor?: string | null
          at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          org_id?: string | null
          project_id?: string | null
          row_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          actor?: string | null
          at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          org_id?: string | null
          project_id?: string | null
          row_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      biometric_consents: {
        Row: {
          created_at: string
          expires_at: string
          granted: boolean
          granted_at: string
          guardian_name: string | null
          guardian_relation: string | null
          guest_id: string
          id: string
          policy_version: string
          project_id: string
          purpose: string
          withdrawn_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          granted: boolean
          granted_at?: string
          guardian_name?: string | null
          guardian_relation?: string | null
          guest_id: string
          id?: string
          policy_version: string
          project_id: string
          purpose?: string
          withdrawn_at?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          granted?: boolean
          granted_at?: string
          guardian_name?: string | null
          guardian_relation?: string | null
          guest_id?: string
          id?: string
          policy_version?: string
          project_id?: string
          purpose?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "biometric_consents_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      budget_categories: {
        Row: {
          id: string
          name: string
          planned_amount: number
          project_id: string
          sort: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          name: string
          planned_amount?: number
          project_id: string
          sort?: number
        }
        Update: {
          id?: string
          name?: string
          planned_amount?: number
          project_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "budget_categories_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      budget_lines: {
        Row: {
          category_id: string
          created_at: string
          id: string
          label: string
          notes: string | null
          planned_amount: number
          project_id: string
          quotation_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category_id: string
          created_at?: string
          id?: string
          label: string
          notes?: string | null
          planned_amount?: number
          project_id: string
          quotation_id?: string | null
          updated_at?: string
        }
        Update: {
          category_id?: string
          created_at?: string
          id?: string
          label?: string
          notes?: string | null
          planned_amount?: number
          project_id?: string
          quotation_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "budget_lines_category_id_project_id_fkey"
            columns: ["category_id", "project_id"]
            isOneToOne: false
            referencedRelation: "budget_categories"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "budget_lines_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "budget_lines_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
        ]
      }
      camera_ingest_credentials: {
        Row: {
          created_at: string
          created_by: string | null
          event_id: string
          id: string
          lut_id: string | null
          password_hash: string
          project_id: string
          revoked_at: string | null
          shooter_name: string
          username: string
          valid_from: string
          valid_until: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          event_id: string
          id?: string
          lut_id?: string | null
          password_hash: string
          project_id: string
          revoked_at?: string | null
          shooter_name: string
          username: string
          valid_from?: string
          valid_until: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          event_id?: string
          id?: string
          lut_id?: string | null
          password_hash?: string
          project_id?: string
          revoked_at?: string | null
          shooter_name?: string
          username?: string
          valid_from?: string
          valid_until?: string
        }
        Relationships: [
          {
            foreignKeyName: "camera_ingest_credentials_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "camera_ingest_credentials_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "camera_ingest_credentials_lut_id_fkey"
            columns: ["lut_id"]
            isOneToOne: false
            referencedRelation: "luts"
            referencedColumns: ["id"]
          },
        ]
      }
      decisions: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          decided_by_names: string[]
          decided_on: string
          id: string
          project_id: string
          related_quotation_id: string | null
          related_vendor_id: string | null
          supersedes_id: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          decided_by_names?: string[]
          decided_on?: string
          id?: string
          project_id: string
          related_quotation_id?: string | null
          related_vendor_id?: string | null
          supersedes_id?: string | null
          title: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          decided_by_names?: string[]
          decided_on?: string
          id?: string
          project_id?: string
          related_quotation_id?: string | null
          related_vendor_id?: string | null
          supersedes_id?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "decisions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decisions_related_quotation_same_project_fkey"
            columns: ["related_quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "decisions_related_quotation_same_project_fkey"
            columns: ["related_quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
          {
            foreignKeyName: "decisions_related_vendor_id_fkey"
            columns: ["related_vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "decisions_supersedes_same_project_fkey"
            columns: ["supersedes_id", "project_id"]
            isOneToOne: false
            referencedRelation: "decisions"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      display_keys: {
        Row: {
          created_at: string
          id: string
          key_hash: string
          label: string
          project_id: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          key_hash: string
          label: string
          project_id: string
          revoked_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          key_hash?: string
          label?: string
          project_id?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "display_keys_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      display_sessions: {
        Row: {
          auth_user_id: string
          claimed_at: string
          display_key_id: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          auth_user_id: string
          claimed_at?: string
          display_key_id: string
          project_id: string
        }
        Update: {
          auth_user_id?: string
          claimed_at?: string
          display_key_id?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "display_sessions_display_key_id_fkey"
            columns: ["display_key_id"]
            isOneToOne: false
            referencedRelation: "display_keys"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "display_sessions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      event_invitations: {
        Row: {
          created_at: string
          event_id: string
          guest_id: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          guest_id: string
          project_id: string
        }
        Update: {
          created_at?: string
          event_id?: string
          guest_id?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_invitations_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "event_invitations_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "event_invitations_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      events: {
        Row: {
          camera_kind: Database["public"]["Enums"]["capture_kind"] | null
          created_at: string
          description: string | null
          dress_code: string | null
          ends_at: string | null
          film_quota: number
          id: string
          is_public: boolean
          name: string
          project_id: string
          reveal_at: string | null
          slug: string
          sort: number
          starts_at: string
          updated_at: string
          venue_id: string | null
        }
        ComputedFields: never
        Insert: {
          camera_kind?: Database["public"]["Enums"]["capture_kind"] | null
          created_at?: string
          description?: string | null
          dress_code?: string | null
          ends_at?: string | null
          film_quota?: number
          id?: string
          is_public?: boolean
          name: string
          project_id: string
          reveal_at?: string | null
          slug: string
          sort?: number
          starts_at: string
          updated_at?: string
          venue_id?: string | null
        }
        Update: {
          camera_kind?: Database["public"]["Enums"]["capture_kind"] | null
          created_at?: string
          description?: string | null
          dress_code?: string | null
          ends_at?: string | null
          film_quota?: number
          id?: string
          is_public?: boolean
          name?: string
          project_id?: string
          reveal_at?: string | null
          slug?: string
          sort?: number
          starts_at?: string
          updated_at?: string
          venue_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "events_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_venue_id_project_id_fkey"
            columns: ["venue_id", "project_id"]
            isOneToOne: false
            referencedRelation: "venues"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      game_answer_keys: {
        Row: {
          correct_option: number | null
          project_id: string
          question_id: string
        }
        ComputedFields: never
        Insert: {
          correct_option?: number | null
          project_id: string
          question_id: string
        }
        Update: {
          correct_option?: number | null
          project_id?: string
          question_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "game_answer_keys_question_id_project_id_fkey"
            columns: ["question_id", "project_id"]
            isOneToOne: false
            referencedRelation: "game_questions"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      game_proof_moderation: {
        Row: {
          project_id: string
          response_id: string
          reviewed_at: string
          reviewed_by: string | null
        }
        ComputedFields: never
        Insert: {
          project_id: string
          response_id: string
          reviewed_at?: string
          reviewed_by?: string | null
        }
        Update: {
          project_id?: string
          response_id?: string
          reviewed_at?: string
          reviewed_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "game_proof_moderation_response_id_project_id_fkey"
            columns: ["response_id", "project_id"]
            isOneToOne: false
            referencedRelation: "game_responses"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      game_questions: {
        Row: {
          closes_at: string | null
          game_id: string
          id: string
          opens_at: string | null
          options: NonNullable<Json>
          points: number
          project_id: string
          prompt: string
          sort: number
        }
        ComputedFields: never
        Insert: {
          closes_at?: string | null
          game_id: string
          id?: string
          opens_at?: string | null
          options?: NonNullable<Json>
          points?: number
          project_id: string
          prompt: string
          sort?: number
        }
        Update: {
          closes_at?: string | null
          game_id?: string
          id?: string
          opens_at?: string | null
          options?: NonNullable<Json>
          points?: number
          project_id?: string
          prompt?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "game_questions_game_id_project_id_fkey"
            columns: ["game_id", "project_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      game_responses: {
        Row: {
          answer: NonNullable<Json>
          created_at: string
          featured: boolean
          game_id: string
          guest_id: string
          id: string
          is_correct: boolean | null
          points_awarded: number
          project_id: string
          proof_attempt: number | null
          proof_bytes: number | null
          proof_path: string | null
          proof_status: Database["public"]["Enums"]["proof_status"] | null
          question_id: string
          review_note: string | null
          share_on_wall: boolean
        }
        ComputedFields: never
        Insert: {
          answer: NonNullable<Json>
          created_at?: string
          featured?: boolean
          game_id: string
          guest_id: string
          id?: string
          is_correct?: boolean | null
          points_awarded?: number
          project_id: string
          proof_attempt?: number | null
          proof_bytes?: number | null
          proof_path?: string | null
          proof_status?: Database["public"]["Enums"]["proof_status"] | null
          question_id: string
          review_note?: string | null
          share_on_wall?: boolean
        }
        Update: {
          answer?: NonNullable<Json>
          created_at?: string
          featured?: boolean
          game_id?: string
          guest_id?: string
          id?: string
          is_correct?: boolean | null
          points_awarded?: number
          project_id?: string
          proof_attempt?: number | null
          proof_bytes?: number | null
          proof_path?: string | null
          proof_status?: Database["public"]["Enums"]["proof_status"] | null
          question_id?: string
          review_note?: string | null
          share_on_wall?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "game_responses_game_id_project_id_fkey"
            columns: ["game_id", "project_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "game_responses_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "game_responses_question_id_project_id_fkey"
            columns: ["question_id", "project_id"]
            isOneToOne: false
            referencedRelation: "game_questions"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      games: {
        Row: {
          config: NonNullable<Json>
          created_at: string
          current_question_id: string | null
          event_id: string | null
          id: string
          kind: Database["public"]["Enums"]["game_kind"]
          project_id: string
          show_on_wall: boolean
          side_scope: Database["public"]["Enums"]["game_side_scope"]
          status: Database["public"]["Enums"]["game_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          created_at?: string
          current_question_id?: string | null
          event_id?: string | null
          id?: string
          kind: Database["public"]["Enums"]["game_kind"]
          project_id: string
          show_on_wall?: boolean
          side_scope?: Database["public"]["Enums"]["game_side_scope"]
          status?: Database["public"]["Enums"]["game_status"]
          title: string
          updated_at?: string
        }
        Update: {
          config?: NonNullable<Json>
          created_at?: string
          current_question_id?: string | null
          event_id?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["game_kind"]
          project_id?: string
          show_on_wall?: boolean
          side_scope?: Database["public"]["Enums"]["game_side_scope"]
          status?: Database["public"]["Enums"]["game_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "games_current_question_fk"
            columns: ["current_question_id", "id"]
            isOneToOne: false
            referencedRelation: "game_questions"
            referencedColumns: ["id", "game_id"]
          },
          {
            foreignKeyName: "games_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "games_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "games_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_experiences: {
        Row: {
          created_at: string
          description: string | null
          id: string
          image_path: string | null
          is_active: boolean
          pledged_amount: number
          project_id: string
          sort: number
          target_amount: number | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          image_path?: string | null
          is_active?: boolean
          pledged_amount?: number
          project_id: string
          sort?: number
          target_amount?: number | null
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          image_path?: string | null
          is_active?: boolean
          pledged_amount?: number
          project_id?: string
          sort?: number
          target_amount?: number | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "gift_experiences_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      gift_pledges: {
        Row: {
          amount: number
          anonymised_at: string | null
          bank_reference: string | null
          display_name: string | null
          experience_id: string | null
          guest_id: string | null
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          pledged_at: string
          project_id: string
          reconciled_at: string | null
          reconciled_by: string | null
          status: Database["public"]["Enums"]["pledge_status"]
          thank_you_sent_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          anonymised_at?: string | null
          bank_reference?: string | null
          display_name?: string | null
          experience_id?: string | null
          guest_id?: string | null
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          pledged_at?: string
          project_id: string
          reconciled_at?: string | null
          reconciled_by?: string | null
          status?: Database["public"]["Enums"]["pledge_status"]
          thank_you_sent_at?: string | null
        }
        Update: {
          amount?: number
          anonymised_at?: string | null
          bank_reference?: string | null
          display_name?: string | null
          experience_id?: string | null
          guest_id?: string | null
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          pledged_at?: string
          project_id?: string
          reconciled_at?: string | null
          reconciled_by?: string | null
          status?: Database["public"]["Enums"]["pledge_status"]
          thank_you_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gift_pledges_experience_id_project_id_fkey"
            columns: ["experience_id", "project_id"]
            isOneToOne: false
            referencedRelation: "gift_experiences"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "gift_pledges_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guest_capture_moderation: {
        Row: {
          capture_id: string
          moderated_at: string
          moderated_by: string | null
          project_id: string
        }
        ComputedFields: never
        Insert: {
          capture_id: string
          moderated_at?: string
          moderated_by?: string | null
          project_id: string
        }
        Update: {
          capture_id?: string
          moderated_at?: string
          moderated_by?: string | null
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_capture_moderation_capture_id_project_id_fkey"
            columns: ["capture_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guest_captures"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guest_captures: {
        Row: {
          bytes: number | null
          caption: string | null
          created_at: string
          event_id: string
          guest_id: string
          height: number | null
          id: string
          kind: Database["public"]["Enums"]["capture_kind"]
          pin_to_wall: boolean
          project_id: string
          storage_path: string
          wall_status: Database["public"]["Enums"]["wall_status"]
          width: number | null
        }
        ComputedFields: never
        Insert: {
          bytes?: number | null
          caption?: string | null
          created_at?: string
          event_id: string
          guest_id: string
          height?: number | null
          id?: string
          kind?: Database["public"]["Enums"]["capture_kind"]
          pin_to_wall?: boolean
          project_id: string
          storage_path: string
          wall_status?: Database["public"]["Enums"]["wall_status"]
          width?: number | null
        }
        Update: {
          bytes?: number | null
          caption?: string | null
          created_at?: string
          event_id?: string
          guest_id?: string
          height?: number | null
          id?: string
          kind?: Database["public"]["Enums"]["capture_kind"]
          pin_to_wall?: boolean
          project_id?: string
          storage_path?: string
          wall_status?: Database["public"]["Enums"]["wall_status"]
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "guest_captures_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "guest_captures_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "guest_captures_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guest_face_enrollments: {
        Row: {
          consent_id: string
          created_at: string
          embedding: string
          expires_at: string
          guest_id: string
          model: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          consent_id: string
          created_at?: string
          embedding: string
          expires_at: string
          guest_id: string
          model?: string
          project_id: string
        }
        Update: {
          consent_id?: string
          created_at?: string
          embedding?: string
          expires_at?: string
          guest_id?: string
          model?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_face_enrollments_consent_id_fkey"
            columns: ["consent_id"]
            isOneToOne: false
            referencedRelation: "biometric_consents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_face_enrollments_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guest_invites: {
        Row: {
          claim_count: number
          guest_id: string
          id: string
          issued_at: string
          issued_by: string | null
          last_claimed_at: string | null
          project_id: string
          revoked_at: string | null
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          claim_count?: number
          guest_id: string
          id?: string
          issued_at?: string
          issued_by?: string | null
          last_claimed_at?: string | null
          project_id: string
          revoked_at?: string | null
          token_hash: string
        }
        Update: {
          claim_count?: number
          guest_id?: string
          id?: string
          issued_at?: string
          issued_by?: string | null
          last_claimed_at?: string | null
          project_id?: string
          revoked_at?: string | null
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_invites_guest_id_fkey"
            columns: ["guest_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guest_invites_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_sessions: {
        Row: {
          auth_user_id: string
          claimed_at: string
          guest_id: string
          project_id: string
          revoked_at: string | null
        }
        ComputedFields: never
        Insert: {
          auth_user_id: string
          claimed_at?: string
          guest_id: string
          project_id: string
          revoked_at?: string | null
        }
        Update: {
          auth_user_id?: string
          claimed_at?: string
          guest_id?: string
          project_id?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "guest_sessions_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guest_travel: {
        Row: {
          arrival_at: string | null
          arrival_mode: Database["public"]["Enums"]["travel_mode"] | null
          arrival_ref: string | null
          created_at: string
          departure_at: string | null
          departure_mode: Database["public"]["Enums"]["travel_mode"] | null
          departure_ref: string | null
          drop_needed: boolean
          guest_id: string
          guest_notes: string | null
          hq_hotel: string | null
          hq_room: string | null
          id: string
          needs_stay: boolean
          pickup_needed: boolean
          project_id: string
          rooms: number | null
          stay_check_in: string | null
          stay_check_out: string | null
          travel_status: Database["public"]["Enums"]["travel_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          arrival_at?: string | null
          arrival_mode?: Database["public"]["Enums"]["travel_mode"] | null
          arrival_ref?: string | null
          created_at?: string
          departure_at?: string | null
          departure_mode?: Database["public"]["Enums"]["travel_mode"] | null
          departure_ref?: string | null
          drop_needed?: boolean
          guest_id: string
          guest_notes?: string | null
          hq_hotel?: string | null
          hq_room?: string | null
          id?: string
          needs_stay?: boolean
          pickup_needed?: boolean
          project_id: string
          rooms?: number | null
          stay_check_in?: string | null
          stay_check_out?: string | null
          travel_status?: Database["public"]["Enums"]["travel_status"]
          updated_at?: string
        }
        Update: {
          arrival_at?: string | null
          arrival_mode?: Database["public"]["Enums"]["travel_mode"] | null
          arrival_ref?: string | null
          created_at?: string
          departure_at?: string | null
          departure_mode?: Database["public"]["Enums"]["travel_mode"] | null
          departure_ref?: string | null
          drop_needed?: boolean
          guest_id?: string
          guest_notes?: string | null
          hq_hotel?: string | null
          hq_room?: string | null
          id?: string
          needs_stay?: boolean
          pickup_needed?: boolean
          project_id?: string
          rooms?: number | null
          stay_check_in?: string | null
          stay_check_out?: string | null
          travel_status?: Database["public"]["Enums"]["travel_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_travel_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guest_wishes: {
        Row: {
          body: string
          created_at: string
          guest_id: string
          id: string
          project_id: string
          show_on_wall: boolean
          wall_status: Database["public"]["Enums"]["wall_status"]
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          guest_id: string
          id?: string
          project_id: string
          show_on_wall?: boolean
          wall_status?: Database["public"]["Enums"]["wall_status"]
        }
        Update: {
          body?: string
          created_at?: string
          guest_id?: string
          id?: string
          project_id?: string
          show_on_wall?: boolean
          wall_status?: Database["public"]["Enums"]["wall_status"]
        }
        Relationships: [
          {
            foreignKeyName: "guest_wishes_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      guests: {
        Row: {
          age_group: Database["public"]["Enums"]["age_group"]
          created_at: string
          email: string | null
          full_name: string
          household_id: string | null
          id: string
          is_minor: boolean | null
          notes: string | null
          phone: string | null
          plus_ones_allowed: number
          project_id: string
          self_joined_at: string | null
          side: Database["public"]["Enums"]["guest_side"] | null
          side_chosen_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          age_group?: Database["public"]["Enums"]["age_group"]
          created_at?: string
          email?: string | null
          full_name: string
          household_id?: string | null
          id?: string
          is_minor?: never
          notes?: string | null
          phone?: string | null
          plus_ones_allowed?: number
          project_id: string
          self_joined_at?: string | null
          side?: Database["public"]["Enums"]["guest_side"] | null
          side_chosen_at?: string | null
          updated_at?: string
        }
        Update: {
          age_group?: Database["public"]["Enums"]["age_group"]
          created_at?: string
          email?: string | null
          full_name?: string
          household_id?: string | null
          id?: string
          is_minor?: never
          notes?: string | null
          phone?: string | null
          plus_ones_allowed?: number
          project_id?: string
          self_joined_at?: string | null
          side?: Database["public"]["Enums"]["guest_side"] | null
          side_chosen_at?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "guests_household_id_project_id_fkey"
            columns: ["household_id", "project_id"]
            isOneToOne: false
            referencedRelation: "households"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "guests_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      households: {
        Row: {
          created_at: string
          id: string
          name: string
          notes: string | null
          project_id: string
          side: Database["public"]["Enums"]["household_side"] | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          notes?: string | null
          project_id: string
          side?: Database["public"]["Enums"]["household_side"] | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          notes?: string | null
          project_id?: string
          side?: Database["public"]["Enums"]["household_side"] | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "households_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      luts: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string
          id: string
          name: string
          org_id: string
          storage_path: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          id?: string
          name: string
          org_id: string
          storage_path: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          id?: string
          name?: string
          org_id?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "luts_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      menu_items: {
        Row: {
          course: string | null
          description: string | null
          dietary: Database["public"]["Enums"]["dietary_pref"] | null
          id: string
          menu_id: string
          name: string
          project_id: string
          sort: number
        }
        ComputedFields: never
        Insert: {
          course?: string | null
          description?: string | null
          dietary?: Database["public"]["Enums"]["dietary_pref"] | null
          id?: string
          menu_id: string
          name: string
          project_id: string
          sort?: number
        }
        Update: {
          course?: string | null
          description?: string | null
          dietary?: Database["public"]["Enums"]["dietary_pref"] | null
          id?: string
          menu_id?: string
          name?: string
          project_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "menu_items_menu_id_project_id_fkey"
            columns: ["menu_id", "project_id"]
            isOneToOne: false
            referencedRelation: "menus"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      menus: {
        Row: {
          caterer_vendor_id: string | null
          created_at: string
          event_id: string
          id: string
          notes: string | null
          project_id: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          caterer_vendor_id?: string | null
          created_at?: string
          event_id: string
          id?: string
          notes?: string | null
          project_id: string
          title: string
          updated_at?: string
        }
        Update: {
          caterer_vendor_id?: string | null
          created_at?: string
          event_id?: string
          id?: string
          notes?: string | null
          project_id?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "menus_caterer_vendor_id_fkey"
            columns: ["caterer_vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "menus_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "menus_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          org_id: string
          role: Database["public"]["Enums"]["org_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          org_id: string
          role: Database["public"]["Enums"]["org_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          org_id?: string
          role?: Database["public"]["Enums"]["org_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          id: string
          name: string
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      payment_schedules: {
        Row: {
          client_amount: number
          due_on: string | null
          id: string
          label: string
          project_id: string
          quotation_id: string
          sort: number
        }
        ComputedFields: never
        Insert: {
          client_amount: number
          due_on?: string | null
          id?: string
          label: string
          project_id: string
          quotation_id: string
          sort?: number
        }
        Update: {
          client_amount?: number
          due_on?: string | null
          id?: string
          label?: string
          project_id?: string
          quotation_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "payment_schedules_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "payment_schedules_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          created_at: string
          direction: Database["public"]["Enums"]["payment_direction"]
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          notes: string | null
          paid_on: string
          payment_schedule_id: string | null
          project_id: string
          quotation_id: string | null
          receipt_path: string | null
          recorded_by: string | null
          reference: string | null
          updated_at: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          direction?: Database["public"]["Enums"]["payment_direction"]
          id?: string
          method: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          paid_on: string
          payment_schedule_id?: string | null
          project_id: string
          quotation_id?: string | null
          receipt_path?: string | null
          recorded_by?: string | null
          reference?: string | null
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          amount?: number
          created_at?: string
          direction?: Database["public"]["Enums"]["payment_direction"]
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          paid_on?: string
          payment_schedule_id?: string | null
          project_id?: string
          quotation_id?: string | null
          receipt_path?: string | null
          recorded_by?: string | null
          reference?: string | null
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_payment_schedule_id_project_id_fkey"
            columns: ["payment_schedule_id", "project_id"]
            isOneToOne: false
            referencedRelation: "payment_schedules"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "payments_payment_schedule_id_project_id_fkey"
            columns: ["payment_schedule_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_payment_schedule_progress"
            referencedColumns: ["schedule_id", "project_id"]
          },
          {
            foreignKeyName: "payments_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "payments_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
          {
            foreignKeyName: "payments_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      photo_faces: {
        Row: {
          bbox: number[]
          created_at: string
          det_score: number | null
          embedding: string
          event_id: string
          expires_at: string
          id: string
          model: string
          photo_id: string
          project_id: string
        }
        ComputedFields: never
        Insert: {
          bbox: number[]
          created_at?: string
          det_score?: number | null
          embedding: string
          event_id: string
          expires_at: string
          id?: string
          model?: string
          photo_id: string
          project_id: string
        }
        Update: {
          bbox?: number[]
          created_at?: string
          det_score?: number | null
          embedding?: string
          event_id?: string
          expires_at?: string
          id?: string
          model?: string
          photo_id?: string
          project_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "photo_faces_photo_id_project_id_fkey"
            columns: ["photo_id", "project_id"]
            isOneToOne: false
            referencedRelation: "photos"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      photos: {
        Row: {
          blink_score: number | null
          credential_id: string | null
          cull_status: Database["public"]["Enums"]["cull_status"]
          embedded_at: string | null
          event_id: string
          face_count: number
          height: number | null
          id: string
          original_filename: string | null
          project_id: string
          published_at: string | null
          received_at: string
          review_status: Database["public"]["Enums"]["review_status"]
          reviewed_by: string | null
          sha256_hash: string
          sharpness: number | null
          shooter_name: string | null
          storage_path_graded: string
          storage_path_thumb: string
          taken_at: string | null
          width: number | null
        }
        ComputedFields: never
        Insert: {
          blink_score?: number | null
          credential_id?: string | null
          cull_status?: Database["public"]["Enums"]["cull_status"]
          embedded_at?: string | null
          event_id: string
          face_count?: number
          height?: number | null
          id?: string
          original_filename?: string | null
          project_id: string
          published_at?: string | null
          received_at?: string
          review_status?: Database["public"]["Enums"]["review_status"]
          reviewed_by?: string | null
          sha256_hash: string
          sharpness?: number | null
          shooter_name?: string | null
          storage_path_graded: string
          storage_path_thumb: string
          taken_at?: string | null
          width?: number | null
        }
        Update: {
          blink_score?: number | null
          credential_id?: string | null
          cull_status?: Database["public"]["Enums"]["cull_status"]
          embedded_at?: string | null
          event_id?: string
          face_count?: number
          height?: number | null
          id?: string
          original_filename?: string | null
          project_id?: string
          published_at?: string | null
          received_at?: string
          review_status?: Database["public"]["Enums"]["review_status"]
          reviewed_by?: string | null
          sha256_hash?: string
          sharpness?: number | null
          shooter_name?: string | null
          storage_path_graded?: string
          storage_path_thumb?: string
          taken_at?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "photos_credential_fk"
            columns: ["credential_id", "project_id", "event_id"]
            isOneToOne: false
            referencedRelation: "camera_ingest_credentials"
            referencedColumns: ["id", "project_id", "event_id"]
          },
          {
            foreignKeyName: "photos_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "photos_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          default_project_id: string | null
          display_name: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_project_id?: string | null
          display_name?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          default_project_id?: string | null
          display_name?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_default_project_id_fkey"
            columns: ["default_project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_join_links: {
        Row: {
          code_hash: string
          enabled: boolean
          max_walk_ins: number
          project_id: string
          rotated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          code_hash: string
          enabled?: boolean
          max_walk_ins?: number
          project_id: string
          rotated_at?: string
          updated_by?: string | null
        }
        Update: {
          code_hash?: string
          enabled?: boolean
          max_walk_ins?: number
          project_id?: string
          rotated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "project_join_links_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_members: {
        Row: {
          created_at: string
          project_id: string
          role: Database["public"]["Enums"]["project_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          project_id: string
          role: Database["public"]["Enums"]["project_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          project_id?: string
          role?: Database["public"]["Enums"]["project_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_vendors: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          project_id: string
          status: Database["public"]["Enums"]["vendor_engagement_status"]
          updated_at: string
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          project_id: string
          status?: Database["public"]["Enums"]["vendor_engagement_status"]
          updated_at?: string
          vendor_id: string
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          project_id?: string
          status?: Database["public"]["Enums"]["vendor_engagement_status"]
          updated_at?: string
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_vendors_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_vendors_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          brand_config: NonNullable<Json>
          created_at: string
          currency: string
          ends_on: string | null
          id: string
          is_primary: boolean
          kind: string
          name: string
          org_id: string
          side_battle_finale_at: string | null
          side_battle_on: boolean
          side_battle_rule: Database["public"]["Enums"]["side_win_rule"]
          slug: string
          starts_on: string | null
          status: Database["public"]["Enums"]["project_status"]
          timezone: string
          updated_at: string
          upi_id: string | null
          upi_payee_name: string | null
        }
        ComputedFields: never
        Insert: {
          brand_config?: NonNullable<Json>
          created_at?: string
          currency?: string
          ends_on?: string | null
          id?: string
          is_primary?: boolean
          kind?: string
          name: string
          org_id: string
          side_battle_finale_at?: string | null
          side_battle_on?: boolean
          side_battle_rule?: Database["public"]["Enums"]["side_win_rule"]
          slug: string
          starts_on?: string | null
          status?: Database["public"]["Enums"]["project_status"]
          timezone?: string
          updated_at?: string
          upi_id?: string | null
          upi_payee_name?: string | null
        }
        Update: {
          brand_config?: NonNullable<Json>
          created_at?: string
          currency?: string
          ends_on?: string | null
          id?: string
          is_primary?: boolean
          kind?: string
          name?: string
          org_id?: string
          side_battle_finale_at?: string | null
          side_battle_on?: boolean
          side_battle_rule?: Database["public"]["Enums"]["side_win_rule"]
          slug?: string
          starts_on?: string | null
          status?: Database["public"]["Enums"]["project_status"]
          timezone?: string
          updated_at?: string
          upi_id?: string | null
          upi_payee_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "projects_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth_key: string
          created_at: string
          endpoint: string
          guest_id: string | null
          id: string
          p256dh: string
          project_id: string
          session_user_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          auth_key: string
          created_at?: string
          endpoint: string
          guest_id?: string | null
          id?: string
          p256dh: string
          project_id: string
          session_user_id?: string | null
          user_id?: string | null
        }
        Update: {
          auth_key?: string
          created_at?: string
          endpoint?: string
          guest_id?: string | null
          id?: string
          p256dh?: string
          project_id?: string
          session_user_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "push_subscriptions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_subscriptions_session_user_id_fkey"
            columns: ["session_user_id"]
            isOneToOne: false
            referencedRelation: "guest_sessions"
            referencedColumns: ["auth_user_id"]
          },
        ]
      }
      quotation_costs: {
        Row: {
          notes: string | null
          project_id: string
          quotation_id: string
          updated_at: string
          vendor_cost_total: number | null
          vendor_subtotal: number
          vendor_tax_pct: number
        }
        ComputedFields: never
        Insert: {
          notes?: string | null
          project_id: string
          quotation_id: string
          updated_at?: string
          vendor_cost_total?: never
          vendor_subtotal?: number
          vendor_tax_pct?: number
        }
        Update: {
          notes?: string | null
          project_id?: string
          quotation_id?: string
          updated_at?: string
          vendor_cost_total?: never
          vendor_subtotal?: number
          vendor_tax_pct?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotation_costs_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "quotation_costs_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
        ]
      }
      quotation_item_costs: {
        Row: {
          item_id: string
          project_id: string
          vendor_unit_cost: number
        }
        ComputedFields: never
        Insert: {
          item_id: string
          project_id: string
          vendor_unit_cost: number
        }
        Update: {
          item_id?: string
          project_id?: string
          vendor_unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotation_item_costs_item_id_project_id_fkey"
            columns: ["item_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotation_items"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      quotation_items: {
        Row: {
          client_amount: number | null
          client_unit_price: number
          description: string
          id: string
          project_id: string
          qty: number
          quotation_id: string
          sort: number
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          client_amount?: never
          client_unit_price?: number
          description: string
          id?: string
          project_id: string
          qty?: number
          quotation_id: string
          sort?: number
          unit?: string | null
        }
        Update: {
          client_amount?: never
          client_unit_price?: number
          description?: string
          id?: string
          project_id?: string
          qty?: number
          quotation_id?: string
          sort?: number
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quotation_items_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "quotation_items_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
        ]
      }
      quotation_terms: {
        Row: {
          body: string
          id: string
          kind: Database["public"]["Enums"]["quotation_term_kind"]
          project_id: string
          quotation_id: string
          sort: number
        }
        ComputedFields: never
        Insert: {
          body: string
          id?: string
          kind: Database["public"]["Enums"]["quotation_term_kind"]
          project_id: string
          quotation_id: string
          sort?: number
        }
        Update: {
          body?: string
          id?: string
          kind?: Database["public"]["Enums"]["quotation_term_kind"]
          project_id?: string
          quotation_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotation_terms_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "quotation_terms_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
        ]
      }
      quotations: {
        Row: {
          client_subtotal: number
          client_tax: number | null
          client_total: number | null
          created_at: string
          created_by: string | null
          currency: string
          event_id: string | null
          id: string
          notes: string | null
          project_id: string
          quoted_on: string | null
          source_intake_id: string | null
          status: Database["public"]["Enums"]["quotation_status"]
          tax_pct: number
          title: string
          updated_at: string
          valid_until: string | null
          vendor_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          client_subtotal?: number
          client_tax?: never
          client_total?: never
          created_at?: string
          created_by?: string | null
          currency?: string
          event_id?: string | null
          id?: string
          notes?: string | null
          project_id: string
          quoted_on?: string | null
          source_intake_id?: string | null
          status?: Database["public"]["Enums"]["quotation_status"]
          tax_pct?: number
          title: string
          updated_at?: string
          valid_until?: string | null
          vendor_id: string
          version?: number
        }
        Update: {
          client_subtotal?: number
          client_tax?: never
          client_total?: never
          created_at?: string
          created_by?: string | null
          currency?: string
          event_id?: string | null
          id?: string
          notes?: string | null
          project_id?: string
          quoted_on?: string | null
          source_intake_id?: string | null
          status?: Database["public"]["Enums"]["quotation_status"]
          tax_pct?: number
          title?: string
          updated_at?: string
          valid_until?: string | null
          vendor_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotations_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "quotations_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "quotations_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotations_source_intake_id_fkey"
            columns: ["source_intake_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_intake_queue"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotations_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      rsvps: {
        Row: {
          created_at: string
          dietary: Database["public"]["Enums"]["dietary_pref"] | null
          dietary_notes: string | null
          event_id: string
          guest_id: string
          id: string
          plus_ones: number
          project_id: string
          responded_at: string | null
          responded_by: string | null
          status: Database["public"]["Enums"]["rsvp_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dietary?: Database["public"]["Enums"]["dietary_pref"] | null
          dietary_notes?: string | null
          event_id: string
          guest_id: string
          id?: string
          plus_ones?: number
          project_id: string
          responded_at?: string | null
          responded_by?: string | null
          status?: Database["public"]["Enums"]["rsvp_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          dietary?: Database["public"]["Enums"]["dietary_pref"] | null
          dietary_notes?: string | null
          event_id?: string
          guest_id?: string
          id?: string
          plus_ones?: number
          project_id?: string
          responded_at?: string | null
          responded_by?: string | null
          status?: Database["public"]["Enums"]["rsvp_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "rsvps_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "rsvps_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "rsvps_guest_id_project_id_fkey"
            columns: ["guest_id", "project_id"]
            isOneToOne: false
            referencedRelation: "guests"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      task_assignees: {
        Row: {
          assignee_name: string | null
          id: string
          project_id: string
          task_id: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          assignee_name?: string | null
          id?: string
          project_id: string
          task_id: string
          user_id?: string | null
        }
        Update: {
          assignee_name?: string | null
          id?: string
          project_id?: string
          task_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_assignees_task_id_project_id_fkey"
            columns: ["task_id", "project_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      tasks: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by: string | null
          description: string | null
          due_on: string | null
          event_id: string | null
          id: string
          priority: number
          project_id: string
          status: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_on?: string | null
          event_id?: string | null
          id?: string
          priority?: number
          project_id: string
          status?: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_on?: string | null
          event_id?: string | null
          id?: string
          priority?: number
          project_id?: string
          status?: Database["public"]["Enums"]["task_status"]
          title?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tasks_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "tasks_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
          {
            foreignKeyName: "tasks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_categories: {
        Row: {
          created_at: string
          id: string
          name: string
          org_id: string
          sort: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          org_id: string
          sort?: number
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          org_id?: string
          sort?: number
        }
        Relationships: [
          {
            foreignKeyName: "vendor_categories_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_contacts: {
        Row: {
          created_at: string
          email: string | null
          id: string
          name: string
          notes: string | null
          org_id: string
          phone: string | null
          role: string | null
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          id?: string
          name: string
          notes?: string | null
          org_id: string
          phone?: string | null
          role?: string | null
          vendor_id: string
        }
        Update: {
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          notes?: string | null
          org_id?: string
          phone?: string | null
          role?: string | null
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_contacts_vendor_id_org_id_fkey"
            columns: ["vendor_id", "org_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      vendor_payouts: {
        Row: {
          amount: number
          created_at: string
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          notes: string | null
          paid_on: string
          project_id: string
          quotation_id: string | null
          receipt_path: string | null
          recorded_by: string | null
          reference: string | null
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          id?: string
          method: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          paid_on: string
          project_id: string
          quotation_id?: string | null
          receipt_path?: string | null
          recorded_by?: string | null
          reference?: string | null
          vendor_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          notes?: string | null
          paid_on?: string
          project_id?: string
          quotation_id?: string | null
          receipt_path?: string | null
          recorded_by?: string | null
          reference?: string | null
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_payouts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_payouts_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "vendor_payouts_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
          {
            foreignKeyName: "vendor_payouts_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      vendor_portfolio: {
        Row: {
          caption: string | null
          created_at: string
          id: string
          org_id: string
          sort: number
          storage_path: string
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          created_at?: string
          id?: string
          org_id: string
          sort?: number
          storage_path: string
          vendor_id: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          id?: string
          org_id?: string
          sort?: number
          storage_path?: string
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_portfolio_vendor_id_org_id_fkey"
            columns: ["vendor_id", "org_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      vendor_price_history: {
        Row: {
          client_price: number | null
          created_at: string
          id: string
          item: string
          observed_on: string
          org_id: string
          project_id: string | null
          source_quotation_id: string | null
          unit: string | null
          vendor_cost: number | null
          vendor_id: string
        }
        ComputedFields: never
        Insert: {
          client_price?: number | null
          created_at?: string
          id?: string
          item: string
          observed_on?: string
          org_id: string
          project_id?: string | null
          source_quotation_id?: string | null
          unit?: string | null
          vendor_cost?: number | null
          vendor_id: string
        }
        Update: {
          client_price?: number | null
          created_at?: string
          id?: string
          item?: string
          observed_on?: string
          org_id?: string
          project_id?: string | null
          source_quotation_id?: string | null
          unit?: string | null
          vendor_cost?: number | null
          vendor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_price_history_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_price_history_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_price_history_source_quotation_id_fkey"
            columns: ["source_quotation_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendor_price_history_source_quotation_id_fkey"
            columns: ["source_quotation_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id"]
          },
          {
            foreignKeyName: "vendor_price_history_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      vendors: {
        Row: {
          address: string | null
          category_id: string | null
          city: string | null
          created_at: string
          created_by: string | null
          email: string | null
          id: string
          instagram: string | null
          is_archived: boolean
          maps_url: string | null
          name: string
          notes: string | null
          org_id: string
          phone: string | null
          rating: number | null
          tags: string[]
          updated_at: string
          website: string | null
          whatsapp: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          category_id?: string | null
          city?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          instagram?: string | null
          is_archived?: boolean
          maps_url?: string | null
          name: string
          notes?: string | null
          org_id: string
          phone?: string | null
          rating?: number | null
          tags?: string[]
          updated_at?: string
          website?: string | null
          whatsapp?: string | null
        }
        Update: {
          address?: string | null
          category_id?: string | null
          city?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          id?: string
          instagram?: string | null
          is_archived?: boolean
          maps_url?: string | null
          name?: string
          notes?: string | null
          org_id?: string
          phone?: string | null
          rating?: number | null
          tags?: string[]
          updated_at?: string
          website?: string | null
          whatsapp?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "vendors_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "vendor_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vendors_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      venues: {
        Row: {
          address: string | null
          created_at: string
          id: string
          maps_url: string | null
          name: string
          notes: string | null
          project_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          id?: string
          maps_url?: string | null
          name: string
          notes?: string | null
          project_id: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          id?: string
          maps_url?: string | null
          name?: string
          notes?: string | null
          project_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "venues_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_intake_queue: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          attachment_paths: string[]
          attempts: number
          created_at: string
          created_by: string | null
          created_quotation_id: string | null
          created_vendor_id: string | null
          extracted: Json | null
          extraction_error: string | null
          id: string
          model: string | null
          org_id: string
          project_id: string | null
          raw_text: string | null
          rejected_reason: string | null
          source: Database["public"]["Enums"]["intake_source"]
          status: Database["public"]["Enums"]["intake_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          attachment_paths?: string[]
          attempts?: number
          created_at?: string
          created_by?: string | null
          created_quotation_id?: string | null
          created_vendor_id?: string | null
          extracted?: Json | null
          extraction_error?: string | null
          id?: string
          model?: string | null
          org_id: string
          project_id?: string | null
          raw_text?: string | null
          rejected_reason?: string | null
          source: Database["public"]["Enums"]["intake_source"]
          status?: Database["public"]["Enums"]["intake_status"]
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          attachment_paths?: string[]
          attempts?: number
          created_at?: string
          created_by?: string | null
          created_quotation_id?: string | null
          created_vendor_id?: string | null
          extracted?: Json | null
          extraction_error?: string | null
          id?: string
          model?: string | null
          org_id?: string
          project_id?: string | null
          raw_text?: string | null
          rejected_reason?: string | null
          source?: Database["public"]["Enums"]["intake_source"]
          status?: Database["public"]["Enums"]["intake_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_intake_created_quotation_fk"
            columns: ["created_quotation_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_intake_created_quotation_fk"
            columns: ["created_quotation_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id"]
          },
          {
            foreignKeyName: "whatsapp_intake_queue_created_vendor_id_fkey"
            columns: ["created_vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_intake_queue_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_intake_queue_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_budget_lines: {
        Row: {
          budget_line_id: string | null
          category_id: string | null
          committed_amount: number | null
          label: string | null
          paid_amount: number | null
          planned_amount: number | null
          project_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "budget_lines_category_id_project_id_fkey"
            columns: ["category_id", "project_id"]
            isOneToOne: false
            referencedRelation: "budget_categories"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      v_catering_headcount: {
        Row: {
          adults: number | null
          attending_guests: number | null
          attending_plus_ones: number | null
          children: number | null
          declined: number | null
          dietary_unspecified: number | null
          eggetarian: number | null
          event_id: string | null
          event_name: string | null
          infants: number | null
          jain: number | null
          maybe: number | null
          non_veg: number | null
          project_id: string | null
          starts_at: string | null
          veg: number | null
          vegan: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "events_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      v_payment_schedule_progress: {
        Row: {
          client_amount: number | null
          due_on: string | null
          label: string | null
          outstanding_amount: number | null
          paid_amount: number | null
          project_id: string | null
          quotation_id: string | null
          schedule_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "payment_schedules_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "quotations"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "payment_schedules_quotation_id_project_id_fkey"
            columns: ["quotation_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_quote_margins"
            referencedColumns: ["quotation_id", "project_id"]
          },
        ]
      }
      v_photo_review_counts: {
        Row: {
          cull_status: Database["public"]["Enums"]["cull_status"] | null
          event_id: string | null
          photos: number | null
          project_id: string | null
          review_status: Database["public"]["Enums"]["review_status"] | null
          shooter_name: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "photos_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "photos_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
        ]
      }
      v_proof_queue_counts: {
        Row: {
          game_id: string | null
          project_id: string | null
          proof_status: Database["public"]["Enums"]["proof_status"] | null
          proofs: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "game_responses_game_id_project_id_fkey"
            columns: ["game_id", "project_id"]
            isOneToOne: false
            referencedRelation: "games"
            referencedColumns: ["id", "project_id"]
          },
        ]
      }
      v_quote_margins: {
        Row: {
          client_total: number | null
          margin: number | null
          margin_pct: number | null
          project_id: string | null
          quotation_id: string | null
          status: Database["public"]["Enums"]["quotation_status"] | null
          title: string | null
          vendor_cost_total: number | null
          vendor_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "quotations_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotations_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      v_wall_queue_counts: {
        Row: {
          captures: number | null
          event_id: string | null
          project_id: string | null
          wall_status: Database["public"]["Enums"]["wall_status"] | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "guest_captures_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id", "project_id"]
          },
          {
            foreignKeyName: "guest_captures_event_id_project_id_fkey"
            columns: ["event_id", "project_id"]
            isOneToOne: false
            referencedRelation: "v_catering_headcount"
            referencedColumns: ["event_id", "project_id"]
          },
        ]
      }
    }
    Functions: {
      add_invite_token: { Args: { p_guest_id: string }; Returns: string }
      approve_intake: {
        Args: { p_intake: string; p_payload: Json }
        Returns: Json
      }
      camera_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          event_id: string
          event_name: string
          film_quota: number
          kind: Database["public"]["Enums"]["capture_kind"]
          reveal_at: string
          revealed: boolean
          server_now: string
          shots_used: number
        }[]
      }
      claim_announcement_push: {
        Args: { p_announcement: string }
        Returns: boolean
      }
      claim_display: {
        Args: { p_key: string; p_project_slug: string }
        Returns: string
      }
      claim_invite: {
        Args: { p_token: string }
        Returns: {
          guest_id: string
          household_id: string
          project_id: string
          project_slug: string
        }[]
      }
      close_game_question: { Args: { p_question: string }; Returns: undefined }
      decide_access_request: {
        Args: {
          p_approve: boolean
          p_request: string
          p_role?: string
          p_scope?: string
        }
        Returns: undefined
      }
      delete_push_subscription: {
        Args: { p_endpoint: string }
        Returns: undefined
      }
      display_game_proofs: {
        Args: { p_limit?: number }
        Returns: {
          approved_at: string
          display_name: string
          game_title: string
          prompt: string
          response_id: string
          storage_path: string
        }[]
      }
      display_project: {
        Args: Record<PropertyKey, never>
        Returns: {
          brand_config: Json
          ends_on: string
          id: string
          name: string
          slug: string
          starts_on: string
          timezone: string
        }[]
      }
      display_wall_captures: {
        Args: { p_limit?: number }
        Returns: {
          caption: string
          capture_id: string
          display_name: string
          storage_path: string
          taken_at: string
        }[]
      }
      display_wall_stats: {
        Args: Record<PropertyKey, never>
        Returns: {
          attending_guests: number
          attending_plus_ones: number
          event_id: string
        }[]
      }
      duplicate_quotation_version: {
        Args: { p_quotation: string }
        Returns: string
      }
      game_bingo_lines: {
        Args: { p_game: string; p_limit?: number }
        Returns: {
          display_name: string
          first_line_at: string
          is_me: boolean
          lines: number
          rank: number
          side: string
        }[]
      }
      game_leaderboard: {
        Args: { p_game: string; p_limit?: number }
        Returns: {
          display_name: string
          is_me: boolean
          points: number
          rank: number
          side: string
        }[]
      }
      game_question_results: {
        Args: { p_game: string }
        Returns: {
          is_correct: boolean
          option_index: number
          question_id: string
          total_answers: number
          votes: number
        }[]
      }
      get_default_project: { Args: Record<PropertyKey, never>; Returns: string }
      gift_progress: {
        Args: { p_project: string }
        Returns: {
          description: string
          id: string
          is_full: boolean
          percent: number
          pledge_count: number
          sort: number
          title: string
        }[]
      }
      gift_retention: {
        Args: { p_project: string }
        Returns: {
          anonymise_at: string
          pledges_with_names: number
          purge_enabled: boolean
        }[]
      }
      hq_biometric_requests: {
        Args: { p_project: string }
        Returns: {
          consented_at: string
          enrolled: boolean
          expires_at: string
          full_name: string
          guardian_name: string
          guardian_relation: string
          guest_id: string
          is_minor: boolean
          walk_in: boolean
          withdrawn_at: string
        }[]
      }
      issue_display_key: {
        Args: { p_label: string; p_project_id: string }
        Returns: string
      }
      issue_invite_token: { Args: { p_guest_id: string }; Returns: string }
      join_as_walk_in: {
        Args: { p_code: string; p_first: string; p_initial: string }
        Returns: string
      }
      list_team_members: {
        Args: Record<PropertyKey, never>
        Returns: {
          email: string
          is_you: boolean
          role: string
          scope: string
          user_id: string
        }[]
      }
      match_my_photos: {
        Args: { p_limit?: number; p_solo_only?: boolean; p_threshold?: number }
        Returns: {
          event_id: string
          photo_id: string
          similarity: number
          storage_path_graded: string
          storage_path_thumb: string
          taken_at: string
        }[]
      }
      my_game_answers: {
        Args: { p_game: string }
        Returns: {
          chosen_option: number
          is_correct: boolean
          points_awarded: number
          question_id: string
        }[]
      }
      my_game_proofs: {
        Args: { p_game: string }
        Returns: {
          attempt: number
          points: number
          proof_path: string
          question_id: string
          response_id: string
          review_note: string
          share_on_wall: boolean
          status: Database["public"]["Enums"]["proof_status"]
          uploaded: boolean
        }[]
      }
      my_game_side: {
        Args: Record<PropertyKey, never>
        Returns: {
          can_choose: boolean
          side: string
          source: string
        }[]
      }
      my_guest_access: {
        Args: Record<PropertyKey, never>
        Returns: {
          walk_in: boolean
        }[]
      }
      my_household: {
        Args: Record<PropertyKey, never>
        Returns: {
          age_group: Database["public"]["Enums"]["age_group"]
          full_name: string
          id: string
          plus_ones_allowed: number
        }[]
      }
      my_vault_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          consent_expires_at: string
          consent_policy_version: string
          consented: boolean
          current_policy_version: string
          enrolled: boolean
          is_minor: boolean
          walk_in: boolean
          window_open: boolean
        }[]
      }
      open_all_game_questions: { Args: { p_game: string }; Returns: number }
      open_game_question: { Args: { p_question: string }; Returns: undefined }
      project_retention: {
        Args: { p_project: string }
        Returns: {
          anchor: string
          biometric_window_closes: string
          game_proofs: number
          guest_captures: number
          guest_purge_at: string
          pro_published_photos: number
          pro_published_purge_at: string
          pro_unpublished_photos: number
          pro_unpublished_purge_at: string
          purge_enabled: boolean
        }[]
      }
      purge_expired_biometrics: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      push_recipients: {
        Args: { p_announcement: string }
        Returns: {
          auth_key: string
          endpoint: string
          p256dh: string
        }[]
      }
      reject_intake: {
        Args: { p_intake: string; p_reason?: string }
        Returns: undefined
      }
      remove_team_member: { Args: { p_user: string }; Returns: undefined }
      request_access: { Args: Record<PropertyKey, never>; Returns: string }
      retention_due: {
        Args: { p_limit?: number }
        Returns: {
          bucket: string
          id: string
          kind: string
          paths: string[]
          project_id: string
        }[]
      }
      retention_mark_purged: {
        Args: { p_ids: string[]; p_kind: string }
        Returns: number
      }
      save_push_subscription: {
        Args: { p_auth: string; p_endpoint: string; p_p256dh: string }
        Returns: undefined
      }
      set_my_guest_side: { Args: { p_side: string }; Returns: undefined }
      set_photo_review: {
        Args: {
          p_ids: string[]
          p_project: string
          p_status: Database["public"]["Enums"]["review_status"]
        }
        Returns: number
      }
      set_side_battle: {
        Args: {
          p_finale: boolean
          p_on: boolean
          p_project: string
          p_rule: Database["public"]["Enums"]["side_win_rule"]
        }
        Returns: undefined
      }
      set_walk_in_join: {
        Args: {
          p_cap: number
          p_enabled: boolean
          p_project: string
          p_rotate?: boolean
        }
        Returns: string
      }
      side_standings: {
        Args: { p_project: string }
        Returns: {
          active_players: number
          avg_points_per_player: number
          battle_on: boolean
          finale_at: string
          side: string
          total_points: number
          winner_rule: string
        }[]
      }
      staff_withdraw_biometric_consent: {
        Args: { p_guest: string; p_reason: string }
        Returns: Json
      }
      vault_enrollment_ticket: {
        Args: Record<PropertyKey, never>
        Returns: {
          consent_id: string
          expires_at: string
          guest_id: string
          project_id: string
        }[]
      }
      withdraw_biometric_consent: {
        Args: { p_guest_id?: string }
        Returns: Json
      }
    }
    Enums: {
      age_group: "adult" | "child" | "infant"
      announcement_kind: "info" | "delay" | "meal" | "transport" | "urgent"
      capture_kind: "disposable" | "instax"
      cull_status: "keep" | "soft_reject" | "reject"
      dietary_pref:
        | "veg"
        | "non_veg"
        | "jain"
        | "vegan"
        | "eggetarian"
        | "other"
      game_kind: "trivia" | "poll" | "scavenger_hunt" | "bingo"
      game_side_scope: "both" | "bride" | "groom"
      game_status: "draft" | "live" | "paused" | "ended"
      guest_side: "bride" | "groom"
      household_side: "bride" | "groom" | "both"
      intake_source: "paste" | "upload" | "share_target"
      intake_status:
        | "pending"
        | "extracting"
        | "extracted"
        | "approved"
        | "rejected"
        | "failed"
      org_role: "owner" | "planner" | "staff"
      payment_direction: "client_to_vendor" | "client_to_agency"
      payment_method:
        | "upi"
        | "bank_transfer"
        | "cash"
        | "card"
        | "cheque"
        | "other"
      pledge_status: "pledged" | "received" | "unmatched" | "cancelled"
      project_role: "client_admin" | "family" | "viewer"
      project_status: "planning" | "live" | "wrapped" | "archived"
      proof_status: "pending" | "approved" | "rejected"
      quotation_status:
        | "draft"
        | "received"
        | "shortlisted"
        | "accepted"
        | "rejected"
        | "expired"
      quotation_term_kind: "inclusion" | "exclusion" | "term"
      review_status: "pending" | "published" | "rejected" | "hidden"
      rsvp_status: "pending" | "attending" | "declined" | "maybe"
      side_win_rule: "total" | "average"
      task_status: "todo" | "in_progress" | "blocked" | "done"
      travel_mode: "flight" | "train" | "road" | "other"
      travel_status: "requested" | "confirmed" | "not_needed"
      vendor_engagement_status:
        | "shortlisted"
        | "negotiating"
        | "booked"
        | "dropped"
      wall_status: "none" | "pending" | "approved" | "hidden"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      age_group: ["adult", "child", "infant"],
      announcement_kind: ["info", "delay", "meal", "transport", "urgent"],
      capture_kind: ["disposable", "instax"],
      cull_status: ["keep", "soft_reject", "reject"],
      dietary_pref: ["veg", "non_veg", "jain", "vegan", "eggetarian", "other"],
      game_kind: ["trivia", "poll", "scavenger_hunt", "bingo"],
      game_side_scope: ["both", "bride", "groom"],
      game_status: ["draft", "live", "paused", "ended"],
      guest_side: ["bride", "groom"],
      household_side: ["bride", "groom", "both"],
      intake_source: ["paste", "upload", "share_target"],
      intake_status: [
        "pending",
        "extracting",
        "extracted",
        "approved",
        "rejected",
        "failed",
      ],
      org_role: ["owner", "planner", "staff"],
      payment_direction: ["client_to_vendor", "client_to_agency"],
      payment_method: [
        "upi",
        "bank_transfer",
        "cash",
        "card",
        "cheque",
        "other",
      ],
      pledge_status: ["pledged", "received", "unmatched", "cancelled"],
      project_role: ["client_admin", "family", "viewer"],
      project_status: ["planning", "live", "wrapped", "archived"],
      proof_status: ["pending", "approved", "rejected"],
      quotation_status: [
        "draft",
        "received",
        "shortlisted",
        "accepted",
        "rejected",
        "expired",
      ],
      quotation_term_kind: ["inclusion", "exclusion", "term"],
      review_status: ["pending", "published", "rejected", "hidden"],
      rsvp_status: ["pending", "attending", "declined", "maybe"],
      side_win_rule: ["total", "average"],
      task_status: ["todo", "in_progress", "blocked", "done"],
      travel_mode: ["flight", "train", "road", "other"],
      travel_status: ["requested", "confirmed", "not_needed"],
      vendor_engagement_status: [
        "shortlisted",
        "negotiating",
        "booked",
        "dropped",
      ],
      wall_status: ["none", "pending", "approved", "hidden"],
    },
  },
} as const
