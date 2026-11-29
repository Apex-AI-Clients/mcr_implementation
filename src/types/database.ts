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
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      accountant_details: {
        Row: {
          client_id: string
          company_name: string
          contact_person: string
          created_at: string
          email_address: string
          id: string
          phone_number: string
          updated_at: string
        }
        Insert: {
          client_id: string
          company_name: string
          contact_person: string
          created_at?: string
          email_address: string
          id?: string
          phone_number: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          company_name?: string
          contact_person?: string
          created_at?: string
          email_address?: string
          id?: string
          phone_number?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "accountant_details_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_summaries: {
        Row: {
          client_id: string
          generated_at: string
          input_fingerprint: string
          kind: string
          model: string
          summary: string
        }
        Insert: {
          client_id: string
          generated_at?: string
          input_fingerprint: string
          kind: string
          model: string
          summary: string
        }
        Update: {
          client_id?: string
          generated_at?: string
          input_fingerprint?: string
          kind?: string
          model?: string
          summary?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_summaries_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      ato_account_analyses: {
        Row: {
          ica_balance: number | null
          ica_balance_date: string | null
          ica_check: Json | null
          ica_checked_at: string | null
          ica_forced: Json | null
          ica_status: string | null
          account_kind: string
          account_label: string
          ai_summary: string | null
          ai_summary_generated_at: string | null
          ai_summary_model: string | null
          analysed_at: string
          balance: number | null
          balance_date: string | null
          client_id: string
          composition: Json
          document_id: string
          entity_matches: boolean | null
          entity_name: string | null
          id: string
          needs_review: boolean
          reviewed_at: string | null
          reviewed_by: string | null
          rows: Json
          summary: Json
          unexplained_difference: number | null
          unparsed_date_rows: number
          warnings: Json
        }
        Insert: {
          ica_balance?: number | null
          ica_balance_date?: string | null
          ica_check?: Json | null
          ica_checked_at?: string | null
          ica_forced?: Json | null
          ica_status?: string | null
          account_kind: string
          account_label: string
          ai_summary?: string | null
          ai_summary_generated_at?: string | null
          ai_summary_model?: string | null
          analysed_at?: string
          balance?: number | null
          balance_date?: string | null
          client_id: string
          composition?: Json
          document_id: string
          entity_matches?: boolean | null
          entity_name?: string | null
          id?: string
          needs_review?: boolean
          reviewed_at?: string | null
          reviewed_by?: string | null
          rows?: Json
          summary?: Json
          unexplained_difference?: number | null
          unparsed_date_rows?: number
          warnings?: Json
        }
        Update: {
          ica_balance?: number | null
          ica_balance_date?: string | null
          ica_check?: Json | null
          ica_checked_at?: string | null
          ica_forced?: Json | null
          ica_status?: string | null
          account_kind?: string
          account_label?: string
          ai_summary?: string | null
          ai_summary_generated_at?: string | null
          ai_summary_model?: string | null
          analysed_at?: string
          balance?: number | null
          balance_date?: string | null
          client_id?: string
          composition?: Json
          document_id?: string
          entity_matches?: boolean | null
          entity_name?: string | null
          id?: string
          needs_review?: boolean
          reviewed_at?: string | null
          reviewed_by?: string | null
          rows?: Json
          summary?: Json
          unexplained_difference?: number | null
          unparsed_date_rows?: number
          warnings?: Json
        }
        Relationships: [
          {
            foreignKeyName: "ato_account_analyses_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ato_account_analyses_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      client_asic_extracts: {
        Row: {
          acn: string
          client_id: string
          extracted_at: string | null
          file_path: string
          id: string
          page_count: number
          section_pages: Json
          uploaded_at: string
          uploaded_by: string
        }
        Insert: {
          acn: string
          client_id: string
          extracted_at?: string | null
          file_path: string
          id?: string
          page_count: number
          section_pages?: Json
          uploaded_at?: string
          uploaded_by: string
        }
        Update: {
          acn?: string
          client_id?: string
          extracted_at?: string | null
          file_path?: string
          id?: string
          page_count?: number
          section_pages?: Json
          uploaded_at?: string
          uploaded_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_asic_extracts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_deletions: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          archived_reason: string | null
          client_id: string
          client_name: string
          deleted_at: string
          deleted_by: string
          id: string
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          archived_reason?: string | null
          client_id: string
          client_name: string
          deleted_at?: string
          deleted_by: string
          id?: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          archived_reason?: string | null
          client_id?: string
          client_name?: string
          deleted_at?: string
          deleted_by?: string
          id?: string
        }
        Relationships: []
      }
      client_line_mapping_changes: {
        Row: {
          action: string
          changed_at: string
          changed_by: string
          client_id: string
          id: string
          label: string | null
          meaning: string
          row_key: string
          rule: string | null
        }
        Insert: {
          action: string
          changed_at?: string
          changed_by: string
          client_id: string
          id?: string
          label?: string | null
          meaning: string
          row_key: string
          rule?: string | null
        }
        Update: {
          action?: string
          changed_at?: string
          changed_by?: string
          client_id?: string
          id?: string
          label?: string | null
          meaning?: string
          row_key?: string
          rule?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_line_mapping_changes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      developer_alerts: {
        Row: {
          created_at: string
          details: Json
          email_error: string | null
          emailed_at: string | null
          id: string
          key: string
          kind: string
          resolved_at: string | null
        }
        Insert: {
          created_at?: string
          details?: Json
          email_error?: string | null
          emailed_at?: string | null
          id?: string
          key: string
          kind: string
          resolved_at?: string | null
        }
        Update: {
          created_at?: string
          details?: Json
          email_error?: string | null
          emailed_at?: string | null
          id?: string
          key?: string
          kind?: string
          resolved_at?: string | null
        }
        Relationships: []
      }
      key_figure_snapshots: {
        Row: {
          ai_check: Json | null
          client_id: string
          computed_at: string
          engine_version: string
          id: string
          input_parts: Json
          inputs_hash: string
          invariants: Json | null
          is_current: boolean
          reason: string
          result: Json
        }
        Insert: {
          ai_check?: Json | null
          client_id: string
          computed_at?: string
          engine_version: string
          id?: string
          input_parts?: Json
          inputs_hash: string
          invariants?: Json | null
          is_current?: boolean
          reason: string
          result: Json
        }
        Update: {
          ai_check?: Json | null
          client_id?: string
          computed_at?: string
          engine_version?: string
          id?: string
          input_parts?: Json
          inputs_hash?: string
          invariants?: Json | null
          is_current?: boolean
          reason?: string
          result?: Json
        }
        Relationships: []
      }
      key_figure_decisions: {
        Row: {
          ai_reason: string | null
          chosen_by: string
          client_id: string
          decided_at: string
          decided_by: string
          document_ids: string[]
          meaning: string
          outcome: string
          possible: Json
          row_keys: string[]
          rule: string | null
        }
        Insert: {
          ai_reason?: string | null
          chosen_by: string
          client_id: string
          decided_at?: string
          decided_by: string
          document_ids?: string[]
          meaning: string
          outcome: string
          possible?: Json
          row_keys?: string[]
          rule?: string | null
        }
        Update: {
          ai_reason?: string | null
          chosen_by?: string
          client_id?: string
          decided_at?: string
          decided_by?: string
          document_ids?: string[]
          meaning?: string
          outcome?: string
          possible?: Json
          row_keys?: string[]
          rule?: string | null
        }
        Relationships: []
      }
      client_line_dismissals: {
        Row: {
          client_id: string
          dismissed_at: string
          dismissed_by: string
          id: string
          label: string | null
          meaning: string
          row_key: string
        }
        Insert: {
          client_id: string
          dismissed_at?: string
          dismissed_by: string
          id?: string
          label?: string | null
          meaning: string
          row_key: string
        }
        Update: {
          client_id?: string
          dismissed_at?: string
          dismissed_by?: string
          id?: string
          label?: string | null
          meaning?: string
          row_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_line_dismissals_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      comparison_source_choices: {
        Row: {
          chosen_at: string
          chosen_by: string
          client_id: string
          document_id: string | null
          id: string
          period_key: string
          statement_kind: string
        }
        Insert: {
          chosen_at?: string
          chosen_by: string
          client_id: string
          document_id?: string | null
          id?: string
          period_key: string
          statement_kind: string
        }
        Update: {
          chosen_at?: string
          chosen_by?: string
          client_id?: string
          document_id?: string | null
          id?: string
          period_key?: string
          statement_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "comparison_source_choices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comparison_source_choices_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      client_line_mappings: {
        Row: {
          auto_rule: string | null
          client_id: string
          confirmed_at: string
          confirmed_by: string
          label: string | null
          meaning: string
          none_printed: boolean
          row_key: string
          section_path: string[]
          statement: string | null
          updated_note: string | null
        }
        Insert: {
          auto_rule?: string | null
          client_id: string
          confirmed_at?: string
          confirmed_by: string
          label?: string | null
          meaning: string
          none_printed?: boolean
          row_key: string
          section_path?: string[]
          statement?: string | null
          updated_note?: string | null
        }
        Update: {
          auto_rule?: string | null
          client_id?: string
          confirmed_at?: string
          confirmed_by?: string
          label?: string | null
          meaning?: string
          none_printed?: boolean
          row_key?: string
          section_path?: string[]
          statement?: string | null
          updated_note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_line_mappings_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      reader_releases: {
        Row: {
          first_seen_at: string
          version: string
        }
        Insert: {
          first_seen_at?: string
          version: string
        }
        Update: {
          first_seen_at?: string
          version?: string
        }
        Relationships: [
        ]
      }
      scan_figure_choices: {
        Row: {
          chosen_at: string
          chosen_by: string
          client_id: string
          column_index: number
          document_id: string
          row_key: string
          source: string
          value: number | null
        }
        Insert: {
          chosen_at?: string
          chosen_by: string
          client_id: string
          column_index: number
          document_id: string
          row_key: string
          source: string
          value?: number | null
        }
        Update: {
          chosen_at?: string
          chosen_by?: string
          client_id?: string
          column_index?: number
          document_id?: string
          row_key?: string
          source?: string
          value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "scan_figure_choices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_figure_choices_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_page_readings: {
        Row: {
          client_id: string
          cost_usd: number | null
          created_at: string
          document_id: string
          error: string | null
          generation_id: string | null
          id: string
          job_id: string
          model: string | null
          output: Json | null
          page: number
          reader: string
          tokens_in: number | null
          tokens_out: number | null
          prompt_version: string | null
        }
        Insert: {
          client_id: string
          cost_usd?: number | null
          created_at?: string
          document_id: string
          error?: string | null
          generation_id?: string | null
          id?: string
          job_id: string
          model?: string | null
          output?: Json | null
          page: number
          reader: string
          tokens_in?: number | null
          tokens_out?: number | null
          prompt_version?: string | null
        }
        Update: {
          client_id?: string
          cost_usd?: number | null
          created_at?: string
          document_id?: string
          error?: string | null
          generation_id?: string | null
          id?: string
          job_id?: string
          model?: string | null
          output?: Json | null
          page?: number
          reader?: string
          tokens_in?: number | null
          tokens_out?: number | null
          prompt_version?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "scan_page_readings_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_page_readings_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_page_readings_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "scan_read_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      scan_read_jobs: {
        Row: {
          client_id: string
          created_at: string
          document_id: string
          done: number
          finished_at: string | null
          id: string
          message: string | null
          reader_version: string
          stage: string | null
          status: string
          total: number
          updated_at: string
        }
        Insert: {
          client_id: string
          created_at?: string
          document_id: string
          done?: number
          finished_at?: string | null
          id?: string
          message?: string | null
          reader_version: string
          stage?: string | null
          status: string
          total?: number
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          document_id?: string
          done?: number
          finished_at?: string | null
          id?: string
          message?: string | null
          reader_version?: string
          stage?: string | null
          status?: string
          total?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "scan_read_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "scan_read_jobs_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          archived_reason: string | null
          ato_admin_confirmed: boolean
          ato_admin_confirmed_at: string | null
          auth_user_id: string | null
          created_at: string
          email: string
          id: string
          name: string
          no_dpn_cleared_at: string | null
          no_dpn_cleared_note: string | null
          no_dpn_confirmed_at: string | null
          no_dpn_confirmed_by: string | null
          phone: string | null
          status: string
          updated_at: string
          workflow: string
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          archived_reason?: string | null
          ato_admin_confirmed?: boolean
          ato_admin_confirmed_at?: string | null
          auth_user_id?: string | null
          created_at?: string
          email: string
          id?: string
          name: string
          no_dpn_cleared_at?: string | null
          no_dpn_cleared_note?: string | null
          no_dpn_confirmed_at?: string | null
          no_dpn_confirmed_by?: string | null
          phone?: string | null
          status?: string
          updated_at?: string
          workflow?: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          archived_reason?: string | null
          ato_admin_confirmed?: boolean
          ato_admin_confirmed_at?: string | null
          auth_user_id?: string | null
          created_at?: string
          email?: string
          id?: string
          name?: string
          no_dpn_cleared_at?: string | null
          no_dpn_cleared_note?: string | null
          no_dpn_confirmed_at?: string | null
          no_dpn_confirmed_by?: string | null
          phone?: string | null
          status?: string
          updated_at?: string
          workflow?: string
        }
        Relationships: []
      }
      company_details: {
        Row: {
          abn_number: string | null
          acn_number: string | null
          asic_extract_date: string | null
          client_id: string
          company_details_source: string | null
          company_name: string | null
          created_at: string
          directors: Json
          email_address: string | null
          entity_type: string
          id: string
          phone_number: string | null
          principal_place_of_business: string | null
          registered_office_address: string | null
          registration_date: string | null
          trust_abn_number: string | null
          trust_name: string | null
          updated_at: string
        }
        Insert: {
          abn_number?: string | null
          acn_number?: string | null
          asic_extract_date?: string | null
          client_id: string
          company_details_source?: string | null
          company_name?: string | null
          created_at?: string
          directors?: Json
          email_address?: string | null
          entity_type?: string
          id?: string
          phone_number?: string | null
          principal_place_of_business?: string | null
          registered_office_address?: string | null
          registration_date?: string | null
          trust_abn_number?: string | null
          trust_name?: string | null
          updated_at?: string
        }
        Update: {
          abn_number?: string | null
          acn_number?: string | null
          asic_extract_date?: string | null
          client_id?: string
          company_details_source?: string | null
          company_name?: string | null
          created_at?: string
          directors?: Json
          email_address?: string | null
          entity_type?: string
          id?: string
          phone_number?: string | null
          principal_place_of_business?: string | null
          registered_office_address?: string | null
          registration_date?: string | null
          trust_abn_number?: string | null
          trust_name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_details_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      cvl_cases: {
        Row: {
          appointment_date: string | null
          client_id: string
          created_at: string
          created_by: string
          forms_prepared_at: string | null
          id: string
          origin: string
          printed_at: string | null
          removed_at: string | null
          removed_by: string | null
          report_date: string | null
          report_return_date: string | null
          sbr_archived_at: string | null
          sbr_archived_by: string | null
          status: string
          summary_date: string | null
          updated_at: string
        }
        Insert: {
          appointment_date?: string | null
          client_id: string
          created_at?: string
          created_by: string
          forms_prepared_at?: string | null
          id?: string
          origin: string
          printed_at?: string | null
          removed_at?: string | null
          removed_by?: string | null
          report_date?: string | null
          report_return_date?: string | null
          sbr_archived_at?: string | null
          sbr_archived_by?: string | null
          status?: string
          summary_date?: string | null
          updated_at?: string
        }
        Update: {
          appointment_date?: string | null
          client_id?: string
          created_at?: string
          created_by?: string
          forms_prepared_at?: string | null
          id?: string
          origin?: string
          printed_at?: string | null
          removed_at?: string | null
          removed_by?: string | null
          report_date?: string | null
          report_return_date?: string | null
          sbr_archived_at?: string | null
          sbr_archived_by?: string | null
          status?: string
          summary_date?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cvl_cases_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      cvl_form_answers: {
        Row: {
          answers: Json
          case_id: string
          edited_keys: string[]
          form_code: string
          form_version: string
          id: string
          subject: string
          updated_at: string
          updated_by: string
        }
        Insert: {
          answers?: Json
          case_id: string
          edited_keys?: string[]
          form_code: string
          form_version: string
          id?: string
          subject: string
          updated_at?: string
          updated_by: string
        }
        Update: {
          answers?: Json
          case_id?: string
          edited_keys?: string[]
          form_code?: string
          form_version?: string
          id?: string
          subject?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "cvl_form_answers_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cvl_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      cvl_form_completions: {
        Row: {
          case_id: string
          completed_at: string
          completed_by: string
          form_code: string
          id: string
          subject: string
        }
        Insert: {
          case_id: string
          completed_at?: string
          completed_by: string
          form_code: string
          id?: string
          subject: string
        }
        Update: {
          case_id?: string
          completed_at?: string
          completed_by?: string
          form_code?: string
          id?: string
          subject?: string
        }
        Relationships: [
          {
            foreignKeyName: "cvl_form_completions_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cvl_cases"
            referencedColumns: ["id"]
          },
        ]
      }
      cvl_generated_documents: {
        Row: {
          answers_snapshot: Json
          case_id: string
          client_id: string
          file_path: string
          form_code: string
          form_versions: Json
          generated_at: string
          generated_by: string
          id: string
          subject: string
          warnings: Json
        }
        Insert: {
          answers_snapshot: Json
          case_id: string
          client_id: string
          file_path: string
          form_code: string
          form_versions: Json
          generated_at?: string
          generated_by: string
          id?: string
          subject: string
          warnings?: Json
        }
        Update: {
          answers_snapshot?: Json
          case_id?: string
          client_id?: string
          file_path?: string
          form_code?: string
          form_versions?: Json
          generated_at?: string
          generated_by?: string
          id?: string
          subject?: string
          warnings?: Json
        }
        Relationships: [
          {
            foreignKeyName: "cvl_generated_documents_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cvl_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cvl_generated_documents_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      cvl_settings: {
        Row: {
          confirmed: boolean
          key: string
          updated_at: string
          updated_by: string | null
          value: Json | null
        }
        Insert: {
          confirmed?: boolean
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json | null
        }
        Update: {
          confirmed?: boolean
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json | null
        }
        Relationships: []
      }
      director_penalty_notices: {
        Row: {
          proof_check: Json | null
          proof_checked_at: string | null
          proof_status: string | null
          acn: string | null
          client_id: string
          company_name: string | null
          created_at: string
          director_name: string | null
          document_id: string
          entered_at: string | null
          entered_by: string | null
          id: string
          issued_on: string | null
          manual_reason: string | null
          notice_type: string | null
          parser_version: number | null
          reference: string | null
          review_reasons: Json
          rows: Json
          source: string
          status: string
          table_layout: string
          total_column2: number | null
          total_column3: number | null
          total_column4: number | null
          total_column5: number | null
          updated_at: string
        }
        Insert: {
          proof_check?: Json | null
          proof_checked_at?: string | null
          proof_status?: string | null
          acn?: string | null
          client_id: string
          company_name?: string | null
          created_at?: string
          director_name?: string | null
          document_id: string
          entered_at?: string | null
          entered_by?: string | null
          id?: string
          issued_on?: string | null
          manual_reason?: string | null
          notice_type?: string | null
          parser_version?: number | null
          reference?: string | null
          review_reasons?: Json
          rows?: Json
          source: string
          status: string
          table_layout?: string
          total_column2?: number | null
          total_column3?: number | null
          total_column4?: number | null
          total_column5?: number | null
          updated_at?: string
        }
        Update: {
          proof_check?: Json | null
          proof_checked_at?: string | null
          proof_status?: string | null
          acn?: string | null
          client_id?: string
          company_name?: string | null
          created_at?: string
          director_name?: string | null
          document_id?: string
          entered_at?: string | null
          entered_by?: string | null
          id?: string
          issued_on?: string | null
          manual_reason?: string | null
          notice_type?: string | null
          parser_version?: number | null
          reference?: string | null
          review_reasons?: Json
          rows?: Json
          source?: string
          status?: string
          table_layout?: string
          total_column2?: number | null
          total_column3?: number | null
          total_column4?: number | null
          total_column5?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "director_penalty_notices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "director_penalty_notices_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_chunks: {
        Row: {
          chunk_index: number
          chunk_text: string
          client_id: string
          created_at: string
          document_id: string
          embedding: string | null
          id: string
          metadata: Json
        }
        Insert: {
          chunk_index: number
          chunk_text: string
          client_id: string
          created_at?: string
          document_id: string
          embedding?: string | null
          id?: string
          metadata?: Json
        }
        Update: {
          chunk_index?: number
          chunk_text?: string
          client_id?: string
          created_at?: string
          document_id?: string
          embedding?: string | null
          id?: string
          metadata?: Json
        }
        Relationships: [
          {
            foreignKeyName: "document_chunks_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          ai_confidence: number | null
          ai_doc_type: string | null
          ai_financial_years: string[] | null
          ai_raw_response: Json | null
          ato_account_kind: string | null
          ato_account_label: string | null
          ato_entity_name: string | null
          category_note: string | null
          client_id: string
          doc_category: string
          extracted_text: string | null
          file_path: string
          file_size_bytes: number
          file_type: string
          fs_override_at: string | null
          fs_override_by: string | null
          fs_override_fy: number | null
          fs_override_kind: string | null
          id: string
          original_filename: string
          reupload_reason: string | null
          reupload_requested: boolean
          status: string
          uploaded_at: string
        }
        Insert: {
          ai_confidence?: number | null
          ai_doc_type?: string | null
          ai_financial_years?: string[] | null
          ai_raw_response?: Json | null
          ato_account_kind?: string | null
          ato_account_label?: string | null
          ato_entity_name?: string | null
          category_note?: string | null
          client_id: string
          doc_category: string
          extracted_text?: string | null
          file_path: string
          file_size_bytes?: number
          file_type: string
          fs_override_at?: string | null
          fs_override_by?: string | null
          fs_override_fy?: number | null
          fs_override_kind?: string | null
          id?: string
          original_filename: string
          reupload_reason?: string | null
          reupload_requested?: boolean
          status?: string
          uploaded_at?: string
        }
        Update: {
          ai_confidence?: number | null
          ai_doc_type?: string | null
          ai_financial_years?: string[] | null
          ai_raw_response?: Json | null
          ato_account_kind?: string | null
          ato_account_label?: string | null
          ato_entity_name?: string | null
          category_note?: string | null
          client_id?: string
          doc_category?: string
          extracted_text?: string | null
          file_path?: string
          file_size_bytes?: number
          file_type?: string
          fs_override_at?: string | null
          fs_override_by?: string | null
          fs_override_fy?: number | null
          fs_override_kind?: string | null
          id?: string
          original_filename?: string
          reupload_reason?: string | null
          reupload_requested?: boolean
          status?: string
          uploaded_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "documents_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_comparison_jobs: {
        Row: {
          client_id: string
          created_at: string
          error: string | null
          extract_errors: Json
          finished_at: string | null
          id: string
          mode: string
          result: Json | null
          started_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          client_id: string
          created_at?: string
          error?: string | null
          extract_errors?: Json
          finished_at?: string | null
          id?: string
          mode?: string
          result?: Json | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          error?: string | null
          extract_errors?: Json
          finished_at?: string | null
          id?: string
          mode?: string
          result?: Json | null
          started_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_comparison_jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_comparisons: {
        Row: {
          ai_summary: string | null
          ai_summary_generated_at: string | null
          ai_summary_model: string | null
          client_id: string
          computed: Json
          financial_years: number[]
          generated_at: string
          id: string
          stale_since: string | null
        }
        Insert: {
          ai_summary?: string | null
          ai_summary_generated_at?: string | null
          ai_summary_model?: string | null
          client_id: string
          computed: Json
          financial_years: number[]
          generated_at?: string
          id?: string
          stale_since?: string | null
        }
        Update: {
          ai_summary?: string | null
          ai_summary_generated_at?: string | null
          ai_summary_model?: string | null
          client_id?: string
          computed?: Json
          financial_years?: number[]
          generated_at?: string
          id?: string
          stale_since?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "financial_comparisons_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_document_extractions: {
        Row: {
          client_id: string
          document_id: string
          encrypted: boolean
          extracted_at: string
          heading_entity: Json | null
          heading_years: number[]
          kind: string
          model: string | null
          page_map: Json
          raw_response: Json | null
          warnings: Json
        }
        Insert: {
          client_id: string
          document_id: string
          encrypted?: boolean
          extracted_at?: string
          heading_entity?: Json | null
          heading_years?: number[]
          kind: string
          model?: string | null
          page_map?: Json
          raw_response?: Json | null
          warnings?: Json
        }
        Update: {
          client_id?: string
          document_id?: string
          encrypted?: boolean
          extracted_at?: string
          heading_entity?: Json | null
          heading_years?: number[]
          kind?: string
          model?: string | null
          page_map?: Json
          raw_response?: Json | null
          warnings?: Json
        }
        Relationships: [
          {
            foreignKeyName: "financial_document_extractions_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_document_extractions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_statements: {
        Row: {
          balance_sheet: Json | null
          bs_document_id: string | null
          bs_extracted_at: string | null
          bs_source_filename: string | null
          bs_warnings: Json
          client_id: string
          document_id: string | null
          extracted_at: string
          extraction_model: string | null
          extraction_warnings: Json
          financial_year: number
          id: string
          income_statement: Json | null
          is_document_id: string | null
          is_extracted_at: string | null
          is_source_filename: string | null
          is_warnings: Json
          period_end_date: string
          period_label: string | null
          period_start_date: string | null
          raw_extraction: Json | null
          source_column: string
          source_filename: string | null
        }
        Insert: {
          balance_sheet?: Json | null
          bs_document_id?: string | null
          bs_extracted_at?: string | null
          bs_source_filename?: string | null
          bs_warnings?: Json
          client_id: string
          document_id?: string | null
          extracted_at?: string
          extraction_model?: string | null
          extraction_warnings?: Json
          financial_year: number
          id?: string
          income_statement?: Json | null
          is_document_id?: string | null
          is_extracted_at?: string | null
          is_source_filename?: string | null
          is_warnings?: Json
          period_end_date: string
          period_label?: string | null
          period_start_date?: string | null
          raw_extraction?: Json | null
          source_column: string
          source_filename?: string | null
        }
        Update: {
          balance_sheet?: Json | null
          bs_document_id?: string | null
          bs_extracted_at?: string | null
          bs_source_filename?: string | null
          bs_warnings?: Json
          client_id?: string
          document_id?: string | null
          extracted_at?: string
          extraction_model?: string | null
          extraction_warnings?: Json
          financial_year?: number
          id?: string
          income_statement?: Json | null
          is_document_id?: string | null
          is_extracted_at?: string | null
          is_source_filename?: string | null
          is_warnings?: Json
          period_end_date?: string
          period_label?: string | null
          period_start_date?: string | null
          raw_extraction?: Json | null
          source_column?: string
          source_filename?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "financial_statements_bs_document_id_fkey"
            columns: ["bs_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_statements_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_statements_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_statements_is_document_id_fkey"
            columns: ["is_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      ica_alerts: {
        Row: {
          document_kind: string
          account_kind: string | null
          client_id: string
          created_at: string
          document_id: string | null
          email_error: string | null
          emailed_at: string | null
          hold_reasons: string[]
          id: string
          resolved_at: string | null
          windows: Json
        }
        Insert: {
          document_kind?: string
          account_kind?: string | null
          client_id: string
          created_at?: string
          document_id?: string | null
          email_error?: string | null
          emailed_at?: string | null
          hold_reasons?: string[]
          id?: string
          resolved_at?: string | null
          windows?: Json
        }
        Update: {
          document_kind?: string
          account_kind?: string | null
          client_id?: string
          created_at?: string
          document_id?: string | null
          email_error?: string | null
          emailed_at?: string | null
          hold_reasons?: string[]
          id?: string
          resolved_at?: string | null
          windows?: Json
        }
        Relationships: []
      }
      ica_learned_patterns: {
        Row: {
          counts: boolean
          disabled_at: string | null
          disabled_by: string | null
          explanation: string
          generation_id: string | null
          id: string
          learned_at: string
          model: string | null
          printed: string
          wording: string
        }
        Insert: {
          counts: boolean
          disabled_at?: string | null
          disabled_by?: string | null
          explanation?: string
          generation_id?: string | null
          id?: string
          learned_at?: string
          model?: string | null
          printed: string
          wording: string
        }
        Update: {
          counts?: boolean
          disabled_at?: string | null
          disabled_by?: string | null
          explanation?: string
          generation_id?: string | null
          id?: string
          learned_at?: string
          model?: string | null
          printed?: string
          wording?: string
        }
        Relationships: []
      }
      lead_activities: {
        Row: {
          author: string
          body: string
          created_at: string
          id: string
          lead_id: string
          type: string
        }
        Insert: {
          author: string
          body: string
          created_at?: string
          id?: string
          lead_id: string
          type: string
        }
        Update: {
          author?: string
          body?: string
          created_at?: string
          id?: string
          lead_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_deletions: {
        Row: {
          deleted_at: string
          deleted_by: string
          external_id: string | null
          id: string
          lead_id: string
          source: string | null
          stage: string | null
        }
        Insert: {
          deleted_at?: string
          deleted_by: string
          external_id?: string | null
          id?: string
          lead_id: string
          source?: string | null
          stage?: string | null
        }
        Update: {
          deleted_at?: string
          deleted_by?: string
          external_id?: string | null
          id?: string
          lead_id?: string
          source?: string | null
          stage?: string | null
        }
        Relationships: []
      }
      lead_intake_log: {
        Row: {
          created_at: string
          error: string | null
          external_id: string | null
          id: string
          outcome: string
          raw_body: Json | null
          source: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          external_id?: string | null
          id?: string
          outcome: string
          raw_body?: Json | null
          source: string
        }
        Update: {
          created_at?: string
          error?: string | null
          external_id?: string | null
          id?: string
          outcome?: string
          raw_body?: Json | null
          source?: string
        }
        Relationships: []
      }
      lead_submissions: {
        Row: {
          after_close: boolean
          converted_client_id: string | null
          debt_max: number | null
          debt_min: number | null
          debt_text: string | null
          email: string
          entity_type: string | null
          external_id: string | null
          id: string
          lead_id: string
          message: string | null
          meta_account_id: string | null
          meta_ad_id: string | null
          meta_ad_name: string | null
          meta_adgroup_id: string | null
          meta_campaign_id: string | null
          meta_campaign_name: string | null
          meta_field_keys: string[] | null
          meta_form_id: string | null
          meta_page_id: string | null
          page_url: string | null
          meta_state_options: string[] | null
          meta_state_raw: string | null
          name: string
          phone: string
          preferred_call_time: string | null
          received_at: string
          source: string
          state: string | null
        }
        Insert: {
          after_close?: boolean
          converted_client_id?: string | null
          debt_max?: number | null
          debt_min?: number | null
          debt_text?: string | null
          email: string
          entity_type?: string | null
          external_id?: string | null
          id?: string
          lead_id: string
          message?: string | null
          meta_account_id?: string | null
          meta_ad_id?: string | null
          meta_ad_name?: string | null
          meta_adgroup_id?: string | null
          meta_campaign_id?: string | null
          meta_campaign_name?: string | null
          meta_field_keys?: string[] | null
          meta_form_id?: string | null
          meta_page_id?: string | null
          page_url?: string | null
          meta_state_options?: string[] | null
          meta_state_raw?: string | null
          name: string
          phone: string
          preferred_call_time?: string | null
          received_at?: string
          source: string
          state?: string | null
        }
        Update: {
          after_close?: boolean
          converted_client_id?: string | null
          debt_max?: number | null
          debt_min?: number | null
          debt_text?: string | null
          email?: string
          entity_type?: string | null
          external_id?: string | null
          id?: string
          lead_id?: string
          message?: string | null
          meta_account_id?: string | null
          meta_ad_id?: string | null
          meta_ad_name?: string | null
          meta_adgroup_id?: string | null
          meta_campaign_id?: string | null
          meta_campaign_name?: string | null
          meta_field_keys?: string[] | null
          meta_form_id?: string | null
          meta_page_id?: string | null
          page_url?: string | null
          meta_state_options?: string[] | null
          meta_state_raw?: string | null
          name?: string
          phone?: string
          preferred_call_time?: string | null
          received_at?: string
          source?: string
          state?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "lead_submissions_converted_client_id_fkey"
            columns: ["converted_client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lead_submissions_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      lead_stages: {
        Row: {
          built_in: boolean
          created_at: string
          created_by: string | null
          former_labels: string[]
          hidden_at: string | null
          key: string
          label: string
          position: number
          updated_at: string
        }
        Insert: {
          built_in?: boolean
          created_at?: string
          created_by?: string | null
          former_labels?: string[]
          hidden_at?: string | null
          key: string
          label: string
          position?: number
          updated_at?: string
        }
        Update: {
          built_in?: boolean
          created_at?: string
          created_by?: string | null
          former_labels?: string[]
          hidden_at?: string | null
          key?: string
          label?: string
          position?: number
          updated_at?: string
        }
        Relationships: []
      }
      leads: {
        Row: {
          company: string | null
          converted_client_id: string | null
          created_at: string
          debt_max: number | null
          debt_min: number | null
          debt_text: string | null
          email: string
          enquiry_count: number
          entity_type: string | null
          entity_type_label: string | null
          external_id: string | null
          id: string
          last_action_at: string
          last_enquiry_at: string
          message: string | null
          meta_account_id: string | null
          meta_ad_id: string | null
          meta_ad_name: string | null
          meta_adgroup_id: string | null
          meta_campaign_id: string | null
          meta_campaign_name: string | null
          meta_form_id: string | null
          meta_page_id: string | null
          meta_state_options: string[] | null
          meta_state_raw: string | null
          name: string
          next_step: string | null
          phone: string
          preferred_call_time: string | null
          reenquired_after_close_at: string | null
          reenquiry_dismissed_at: string | null
          reenquiry_dismissed_by: string | null
          source: string
          source_label: string | null
          stage: string
          stage_since: string
          state: string | null
          updated_at: string
        }
        Insert: {
          company?: string | null
          converted_client_id?: string | null
          created_at?: string
          debt_max?: number | null
          debt_min?: number | null
          debt_text?: string | null
          email: string
          enquiry_count?: number
          entity_type?: string | null
          entity_type_label?: string | null
          external_id?: string | null
          id?: string
          last_action_at?: string
          last_enquiry_at?: string
          message?: string | null
          meta_account_id?: string | null
          meta_ad_id?: string | null
          meta_ad_name?: string | null
          meta_adgroup_id?: string | null
          meta_campaign_id?: string | null
          meta_campaign_name?: string | null
          meta_form_id?: string | null
          meta_page_id?: string | null
          meta_state_options?: string[] | null
          meta_state_raw?: string | null
          name: string
          next_step?: string | null
          phone: string
          preferred_call_time?: string | null
          reenquired_after_close_at?: string | null
          reenquiry_dismissed_at?: string | null
          reenquiry_dismissed_by?: string | null
          source: string
          source_label?: string | null
          stage?: string
          stage_since?: string
          state?: string | null
          updated_at?: string
        }
        Update: {
          company?: string | null
          converted_client_id?: string | null
          created_at?: string
          debt_max?: number | null
          debt_min?: number | null
          debt_text?: string | null
          email?: string
          enquiry_count?: number
          entity_type?: string | null
          entity_type_label?: string | null
          external_id?: string | null
          id?: string
          last_action_at?: string
          last_enquiry_at?: string
          message?: string | null
          meta_account_id?: string | null
          meta_ad_id?: string | null
          meta_ad_name?: string | null
          meta_adgroup_id?: string | null
          meta_campaign_id?: string | null
          meta_campaign_name?: string | null
          meta_form_id?: string | null
          meta_page_id?: string | null
          meta_state_options?: string[] | null
          meta_state_raw?: string | null
          name?: string
          next_step?: string | null
          phone?: string
          preferred_call_time?: string | null
          reenquired_after_close_at?: string | null
          reenquiry_dismissed_at?: string | null
          reenquiry_dismissed_by?: string | null
          source?: string
          source_label?: string | null
          stage?: string
          stage_since?: string
          state?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_converted_client_id_fkey"
            columns: ["converted_client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_stage_fkey"
            columns: ["stage"]
            isOneToOne: false
            referencedRelation: "lead_stages"
            referencedColumns: ["key"]
          },
        ]
      }
      lodgement_analyses: {
        Row: {
          ica_balance: number | null
          ica_balance_date: string | null
          ica_check: Json | null
          ica_checked_at: string | null
          ica_forced: Json | null
          ica_status: string | null
          ai_summary: string | null
          ai_summary_generated_at: string | null
          ai_summary_model: string | null
          analysed_at: string
          client_id: string
          company_name_in_csv: string | null
          cumulative_days_late: number
          debt_breakdown: Json | null
          document_id: string
          dpn_risk: Json | null
          id: string
          number_of_late_lodgements: number
          row_count: number
          rows: Json
          source_filename: string
          statement_label: string | null
          unparsed_date_rows: number
          warnings: Json
        }
        Insert: {
          ica_balance?: number | null
          ica_balance_date?: string | null
          ica_check?: Json | null
          ica_checked_at?: string | null
          ica_forced?: Json | null
          ica_status?: string | null
          ai_summary?: string | null
          ai_summary_generated_at?: string | null
          ai_summary_model?: string | null
          analysed_at?: string
          client_id: string
          company_name_in_csv?: string | null
          cumulative_days_late: number
          debt_breakdown?: Json | null
          document_id: string
          dpn_risk?: Json | null
          id?: string
          number_of_late_lodgements: number
          row_count: number
          rows: Json
          source_filename: string
          statement_label?: string | null
          unparsed_date_rows?: number
          warnings?: Json
        }
        Update: {
          ica_balance?: number | null
          ica_balance_date?: string | null
          ica_check?: Json | null
          ica_checked_at?: string | null
          ica_forced?: Json | null
          ica_status?: string | null
          ai_summary?: string | null
          ai_summary_generated_at?: string | null
          ai_summary_model?: string | null
          analysed_at?: string
          client_id?: string
          company_name_in_csv?: string | null
          cumulative_days_late?: number
          debt_breakdown?: Json | null
          document_id?: string
          dpn_risk?: Json | null
          id?: string
          number_of_late_lodgements?: number
          row_count?: number
          rows?: Json
          source_filename?: string
          statement_label?: string | null
          unparsed_date_rows?: number
          warnings?: Json
        }
        Relationships: [
          {
            foreignKeyName: "lodgement_analyses_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lodgement_analyses_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      printed_reads: {
        Row: {
          client_id: string
          document_id: string
          issues: Json
          page_count: number | null
          read_at: string
          reader_version: string
          statements: Json
          status: string
          scan: Json | null
          report: Json | null
        }
        Insert: {
          client_id: string
          document_id: string
          issues?: Json
          page_count?: number | null
          read_at?: string
          reader_version: string
          statements?: Json
          status: string
          scan?: Json | null
          report?: Json | null
        }
        Update: {
          client_id?: string
          document_id?: string
          issues?: Json
          page_count?: number | null
          read_at?: string
          reader_version?: string
          statements?: Json
          status?: string
          scan?: Json | null
          report?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "printed_reads_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "printed_reads_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      proof_bank: {
        Row: {
          client_id: string
          document_id: string
          expected: Json
          id: string
          joined_at: string
          kind: string
        }
        Insert: {
          client_id: string
          document_id: string
          expected: Json
          id?: string
          joined_at?: string
          kind: string
        }
        Update: {
          client_id?: string
          document_id?: string
          expected?: Json
          id?: string
          joined_at?: string
          kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "proof_bank_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "proof_bank_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      sbr_case_import_corrections: {
        Row: {
          applied: Json
          case_id: string | null
          client_name: string
          created_at: string
          id: string
          import_id: string
          previous: Json
        }
        Insert: {
          applied: Json
          case_id?: string | null
          client_name: string
          created_at?: string
          id?: string
          import_id: string
          previous: Json
        }
        Update: {
          applied?: Json
          case_id?: string | null
          client_name?: string
          created_at?: string
          id?: string
          import_id?: string
          previous?: Json
        }
        Relationships: [
          {
            foreignKeyName: "sbr_case_import_corrections_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "sbr_historical_cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sbr_case_import_corrections_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "sbr_case_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      sbr_case_imports: {
        Row: {
          counts: Json
          file_name: string
          id: string
          undone_at: string | null
          undone_by: string | null
          uploaded_at: string
          uploaded_by: string
          uploaded_by_user_id: string | null
        }
        Insert: {
          counts?: Json
          file_name: string
          id?: string
          undone_at?: string | null
          undone_by?: string | null
          uploaded_at?: string
          uploaded_by: string
          uploaded_by_user_id?: string | null
        }
        Update: {
          counts?: Json
          file_name?: string
          id?: string
          undone_at?: string | null
          undone_by?: string | null
          uploaded_at?: string
          uploaded_by?: string
          uploaded_by_user_id?: string | null
        }
        Relationships: []
      }
      sbr_historical_cases: {
        Row: {
          accepted: boolean
          added_at: string
          business_type: string | null
          client_name: string
          creditor_amount: number
          cumulative_days_late: number
          days_since_last_payment: number
          director_loan_at_appointment: boolean
          director_loan_payable_amount: number | null
          director_loan_raw: string | null
          director_loan_receivable_amount: number
          dpn: boolean
          excluded: boolean
          excluded_reason: string | null
          id: string
          import_id: string | null
          name_key: string | null
          no_payments_ever: boolean | null
          number_of_creditors: number | null
          number_of_late_lodgements: number
          outcome_percent: number
          payment_plan_type: string
          raw: Json | null
          sbr_payment: number
          term_months: number | null
        }
        Insert: {
          accepted: boolean
          added_at?: string
          business_type?: string | null
          client_name: string
          creditor_amount: number
          cumulative_days_late: number
          days_since_last_payment: number
          director_loan_at_appointment: boolean
          director_loan_payable_amount?: number | null
          director_loan_raw?: string | null
          director_loan_receivable_amount?: number
          dpn: boolean
          excluded?: boolean
          excluded_reason?: string | null
          id?: string
          import_id?: string | null
          name_key?: string | null
          no_payments_ever?: boolean | null
          number_of_creditors?: number | null
          number_of_late_lodgements: number
          outcome_percent: number
          payment_plan_type: string
          raw?: Json | null
          sbr_payment: number
          term_months?: number | null
        }
        Update: {
          accepted?: boolean
          added_at?: string
          business_type?: string | null
          client_name?: string
          creditor_amount?: number
          cumulative_days_late?: number
          days_since_last_payment?: number
          director_loan_at_appointment?: boolean
          director_loan_payable_amount?: number | null
          director_loan_raw?: string | null
          director_loan_receivable_amount?: number
          dpn?: boolean
          excluded?: boolean
          excluded_reason?: string | null
          id?: string
          import_id?: string | null
          name_key?: string | null
          no_payments_ever?: boolean | null
          number_of_creditors?: number | null
          number_of_late_lodgements?: number
          outcome_percent?: number
          payment_plan_type?: string
          raw?: Json | null
          sbr_payment?: number
          term_months?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "sbr_historical_cases_import_id_fkey"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "sbr_case_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      sbr_outcome_predictions: {
        Row: {
          client_id: string
          comparable_case_ids: string[]
          computed_at: string
          creditors: Json | null
          id: string
          input_features: Json
          input_overrides: Json | null
          practitioner_fee_rate: number
          predicted_high_percent: number
          predicted_low_percent: number
          predicted_outcome_percent: number
          stale_reason: string | null
          total_creditor_amount: number | null
          training_set_size: number
        }
        Insert: {
          client_id: string
          comparable_case_ids: string[]
          computed_at?: string
          creditors?: Json | null
          id?: string
          input_features: Json
          input_overrides?: Json | null
          practitioner_fee_rate?: number
          predicted_high_percent: number
          predicted_low_percent: number
          predicted_outcome_percent: number
          stale_reason?: string | null
          total_creditor_amount?: number | null
          training_set_size: number
        }
        Update: {
          client_id?: string
          comparable_case_ids?: string[]
          computed_at?: string
          creditors?: Json | null
          id?: string
          input_features?: Json
          input_overrides?: Json | null
          practitioner_fee_rate?: number
          predicted_high_percent?: number
          predicted_low_percent?: number
          predicted_outcome_percent?: number
          stale_reason?: string | null
          total_creditor_amount?: number | null
          training_set_size?: number
        }
        Relationships: [
          {
            foreignKeyName: "sbr_outcome_predictions_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      sbr_readiness_reviews: {
        Row: {
          client_id: string
          fingerprint: string
          item: string
          reviewed_at: string
          reviewed_by: string
        }
        Insert: {
          client_id: string
          fingerprint: string
          item: string
          reviewed_at?: string
          reviewed_by: string
        }
        Update: {
          client_id?: string
          fingerprint?: string
          item?: string
          reviewed_at?: string
          reviewed_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "sbr_readiness_reviews_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      cvl_convert_client: {
        Args: { p_by: string; p_client_id: string }
        Returns: string
      }
      ingest_lead_submission: {
        Args: {
          p_latest_touch?: boolean
          p_note_author: string
          p_note_body: string
          p_submission: Json
        }
        Returns: {
          lead_id: string
          outcome: string
        }[]
      }
      match_document_chunks: {
        Args: {
          match_client_id: string
          match_count?: number
          match_threshold?: number
          query_embedding: string
        }
        Returns: {
          chunk_text: string
          id: string
          metadata: Json
          similarity: number
        }[]
      }
      sbr_apply_case_import: {
        Args: { p_corrections: Json; p_import: Json; p_new_cases: Json }
        Returns: string
      }
      sbr_name_key: { Args: { p_name: string }; Returns: string }
      sbr_undo_case_import: {
        Args: { p_import_id: string; p_undone_by: string }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
