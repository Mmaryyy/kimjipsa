type TodoRow = {
  id: string;
  family_id: string;
  title: string;
  due_on: string | null;
  visibility: "shared" | "private";
  owner_id: string | null;
  completed_at: string | null;
  completed_by: string | null;
  created_at: string;
  updated_at: string;
};
type CartRow = {
  id: string;
  created_at: string;
  family_id: string;
  name: string;
  quantity: number;
  unit_id: string | null;
  category_id: string | null;
  memo: string;
  link_url: string;
  added_by: string | null;
  checked_by: string | null;
  checked_at: string | null;
  is_checked: boolean;
  inventory_item_id: string | null;
  purchased_at: string | null;
};
type InventoryRow = {
  id: string;
  family_id: string;
  name: string;
  mode: string;
  quantity: number;
  status: string;
  unit_id: string | null;
  category_id: string | null;
  location_id: string | null;
  min_quantity: number | null;
  expires_on: string | null;
};
type InventoryMetaRow = {
  id: string;
  family_id: string;
  name: string;
  sort_order: number;
  enabled?: boolean;
  icon_kind?: string | null;
  icon_value?: string;
};
type ProjectRow = {
  choice_merge_notice: boolean;
  id: string;
  family_id: string;
  title: string;
  description: string;
  starts_on: string | null;
  target_on: string | null;
  status: string;
  modules: string[];
  budget_limit: number | null;
  created_by: string | null;
  sort_order: number;
};
type ProjectChildRow = { id: string; family_id: string; project_id: string };
type ProjectAreaRow = ProjectChildRow & { name: string; sort_order: number };
type ProjectMilestoneRow = ProjectChildRow & {
  area_id: string | null;
  title: string;
  starts_on: string | null;
  ends_on: string | null;
  is_tentative: boolean;
  memo: string;
  event_id: string | null;
};
type ProjectTaskRow = ProjectChildRow & {
  area_id: string | null;
  title: string;
  assignee_kind: string;
  assignee_id: string | null;
  status: string;
  starts_on: string | null;
  due_on: string | null;
  depends_note: string;
  memo: string;
  completed_by: string | null;
  completed_at: string | null;
};
type ProjectDecisionRow = ProjectChildRow & {
  question: string;
  status: string;
  due_on: string | null;
  options: string;
  final_choice: string;
  candidate_list_id: string;
  selected_candidate_id: string | null;
  decided_at: string | null;
  decided_by: string | null;
  area_id: string | null;
  task_id: string | null;
};
type ProjectOpinionRow = {
  id: string;
  family_id: string;
  decision_id: string;
  user_id: string | null;
  opinion: string;
};
type ProjectReservationRow = ProjectChildRow & {
  area_id: string | null;
  title: string;
  kind: string;
  status: string;
  starts_on: string | null;
  ends_on: string | null;
  reference_no: string;
  links: string[];
  cancel_deadline: string | null;
  payment_deadline: string | null;
  total_amount: number | null;
  paid_amount: number | null;
  memo: string;
  event_id: string | null;
};
type ProjectItineraryRow = ProjectChildRow & {
  starts_on: string;
  ends_on: string | null;
  place: string;
  title: string;
  links: string[];
  memo: string;
  event_id: string | null;
};
type ProjectExpenseRow = ProjectChildRow & {
  reservation_id: string | null;
  area_id: string | null;
  title: string;
  estimated_amount: number | null;
  planned_on: string | null;
  actual_amount: number | null;
  paid_on: string | null;
  payer_id: string | null;
  links: string[];
  memo: string;
};

type ProjectListRow = ProjectChildRow & {
  kind: string;
  name: string;
  columns: Json;
  tags: Json;
  quantity_list_id: string | null;
  quantity_tag_key: string | null;
  sort_order: number;
};
type ProjectListItemRow = {
  id: string;
  family_id: string;
  list_id: string;
  title: string;
  status: string | null;
  price: number | null;
  links: string[];
  values: Json;
  tags: string[];
  done_tags: string[];
  memo: string;
  sort_order: number;
};
type ProjectPhotoRow = {
  id: string;
  family_id: string;
  item_id: string;
  storage_path: string;
  thumb_path: string;
  created_by: string | null;
  is_ready: boolean;
  created_at: string;
  sort_order: number;
  upload_key: string | null;
};
// P2/P3/P4 migration contract. Regenerate with `supabase gen types typescript --local`
// after applying the migration to a local Supabase instance.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];
type Table<Row, Insert> = {
  Row: Row;
  Insert: Insert;
  Update: Partial<Insert>;
  Relationships: [];
};
// Entities supply their domain unions without making shared depend on them.
type UserRow<Provider extends string> = {
  id: string;
  provider: Provider;
  provider_user_id: string;
  display_name: string;
  terms_accepted_at: string | null;
  privacy_accepted_at: string | null;
  terms_version: string | null;
  push_enabled: boolean;
  morning_summary_time: string;
  amount_format: string;
  home_view: string;
  upcoming_enabled: boolean;
  project_deadlines_enabled: boolean;
  upcoming_count: number;
};
type FamilyRow = { id: string; name: string; expiry_days: number };
type MembershipRow<Role extends string> = {
  user_id: string;
  family_id: string;
  role: Role;
};
type InviteRow = {
  token: string;
  family_id: string;
  created_by: string | null;
  expires_at: string;
  accepted_by: string | null;
  accepted_at: string | null;
};
export type Database<
  Role extends string = string,
  Provider extends string = string,
> = {
  public: {
    Tables: {
      user_bot_settings: Table<
        { user_id: string; bot_type: string },
        { user_id: string; bot_type: string }
      >;
      cart_items: Table<CartRow, CartRow>;
      todos: Table<TodoRow, never>;
      projects: Table<ProjectRow, never>;
      project_areas: Table<ProjectAreaRow, never>;
      project_milestones: Table<ProjectMilestoneRow, never>;
      project_tasks: Table<ProjectTaskRow, never>;
      project_decisions: Table<ProjectDecisionRow, never>;
      project_decision_opinions: Omit<
        Table<ProjectOpinionRow, never>,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "project_decision_opinions_decision_id_family_id_fkey";
            columns: ["decision_id", "family_id"];
            isOneToOne: false;
            referencedRelation: "project_decisions";
            referencedColumns: ["id", "family_id"];
          },
        ];
      };
      project_decision_opinion_reactions: Omit<
        Table<
          {
            family_id: string;
            opinion_id: string;
            user_id: string;
            reaction: "up" | "down";
          },
          never
        >,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "project_opinion_reactions_opinion_family_fkey";
            columns: ["opinion_id", "family_id"];
            isOneToOne: false;
            referencedRelation: "project_decision_opinions";
            referencedColumns: ["id", "family_id"];
          },
        ];
      };
      project_reservations: Table<ProjectReservationRow, never>;
      project_itinerary: Table<ProjectItineraryRow, never>;
      project_expenses: Table<ProjectExpenseRow, never>;
      project_lists: Table<ProjectListRow, never>;
      project_list_items: Omit<
        Table<ProjectListItemRow, never>,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "project_list_items_list_id_family_id_fkey";
            columns: ["list_id", "family_id"];
            isOneToOne: false;
            referencedRelation: "project_lists";
            referencedColumns: ["id", "family_id"];
          },
        ];
      };
      project_candidate_recipients: Omit<
        Table<
          {
            family_id: string;
            candidate_id: string;
            list_id: string;
            person_id: string;
          },
          never
        >,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "project_candidate_recipients_candidate_fkey";
            columns: ["candidate_id", "list_id", "family_id"];
            isOneToOne: false;
            referencedRelation: "project_list_items";
            referencedColumns: ["id", "list_id", "family_id"];
          },
        ];
      };
      project_candidate_votes: Omit<
        Table<
          {
            family_id: string;
            candidate_id: string;
            user_id: string;
            vote: "up" | "down";
          },
          never
        >,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "project_candidate_votes_candidate_fkey";
            columns: ["candidate_id", "family_id"];
            isOneToOne: false;
            referencedRelation: "project_list_items";
            referencedColumns: ["id", "family_id"];
          },
        ];
      };
      project_photos: Omit<Table<ProjectPhotoRow, never>, "Relationships"> & {
        Relationships: [
          {
            foreignKeyName: "project_photos_item_id_family_id_fkey";
            columns: ["item_id", "family_id"];
            isOneToOne: false;
            referencedRelation: "project_list_items";
            referencedColumns: ["id", "family_id"];
          },
        ];
      };
      frequent_cart_overrides: Table<
        {
          family_id: string;
          normalized_name: string;
          category_id: string | null;
          unit_id: string | null;
          memo: string | null;
          link_url: string | null;
          hidden: boolean;
        },
        {
          family_id: string;
          normalized_name: string;
          category_id: string | null;
          unit_id: string | null;
          memo: string | null;
          link_url: string | null;
          hidden: boolean;
        }
      >;

      inventory_items: Table<InventoryRow, InventoryRow>;
      inventory_categories: Table<InventoryMetaRow, InventoryMetaRow>;
      locations: Table<InventoryMetaRow, InventoryMetaRow>;
      units: Table<InventoryMetaRow, InventoryMetaRow>;
      push_subscriptions: Table<
        { user_id: string; endpoint: string; keys: Json; created_at: string },
        { user_id: string; endpoint: string; keys: Json; created_at?: string }
      >;
      notifications: Table<
        {
          id: string;
          user_id: string;
          family_id: string;
          kind: string;
          payload: Json;
          read_at: string | null;
          created_at: string;
        },
        {
          user_id: string;
          family_id: string;
          kind: string;
          payload: Json;
          read_at?: string | null;
          created_at?: string;
          id?: string;
        }
      >;
      event_category_saved_colors: Table<
        { family_id: string; color: string; saved_at: string },
        { family_id: string; color: string; saved_at?: string }
      >;
      event_categories: Table<
        {
          id: string;
          family_id: string;
          name: string;
          color: string;
          sort_order: number;
        },
        {
          id?: string;
          family_id: string;
          name: string;
          color: string;
          sort_order: number;
        }
      >;
      events: Table<
        {
          recurrence: string | null;
          recurrence_until: string | null;
          id: string;
          family_id: string;
          owner_id: string | null;
          visibility: string;
          start_date: string;
          end_date: string;
          start_time: string | null;
          end_time: string | null;
          is_all_day: boolean;
          kind: string;
        },
        {
          id?: string;
          family_id: string;
          owner_id: string;
          visibility?: string;
          start_date: string;
          end_date: string;
          start_time: string | null;
          end_time: string | null;
          is_all_day?: boolean;
          kind?: string;
        }
      >;
      event_exceptions: Omit<
        Table<
          {
            event_id: string;
            original_date: string;
            family_id: string;
            cancelled: boolean;
            start_date: string;
            end_date: string;
            start_time: string | null;
            end_time: string | null;
            is_all_day: boolean;
          },
          never
        >,
        "Relationships"
      > & { Relationships: [] };
      event_exception_details: Omit<
        Table<
          {
            event_id: string;
            original_date: string;
            family_id: string;
            title: string;
            place: string;
            memo: string;
            category_id: string;
            remind_before: number | null;
          },
          never
        >,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "event_exception_details_event_id_original_date_family_id_fkey";
            columns: ["event_id", "original_date", "family_id"];
            isOneToOne: true;
            referencedRelation: "event_exceptions";
            referencedColumns: ["event_id", "original_date", "family_id"];
          },
        ];
      };
      event_details: Omit<
        Table<
          {
            event_id: string;
            family_id: string;
            title: string;
            place: string;
            memo: string;
            category_id: string;
            dday_style: string;
            celebrate_message: string;
            remind_before: number | null;
          },
          {
            event_id: string;
            family_id: string;
            title: string;
            place?: string;
            memo?: string;
            category_id: string;
            dday_style?: string;
            celebrate_message?: string;
            remind_before?: number | null;
          }
        >,
        "Relationships"
      > & {
        Relationships: [
          {
            foreignKeyName: "event_details_event_id_family_id_fkey";
            columns: ["event_id", "family_id"];
            isOneToOne: true;
            referencedRelation: "events";
            referencedColumns: ["id", "family_id"];
          },
        ];
      };
      dday_card_dismissals: Table<
        { user_id: string; event_id: string; year: number },
        { user_id: string; event_id: string; year: number }
      >;
      users: Table<
        UserRow<Provider>,
        Omit<
          UserRow<Provider>,
          | "amount_format"
          | "home_view"
          | "upcoming_enabled"
          | "project_deadlines_enabled"
          | "upcoming_count"
          | "push_enabled"
          | "morning_summary_time"
        > &
          Partial<
            Pick<
              UserRow<Provider>,
              | "amount_format"
              | "home_view"
              | "upcoming_enabled"
              | "project_deadlines_enabled"
              | "upcoming_count"
              | "push_enabled"
              | "morning_summary_time"
            >
          >
      >;
      families: Table<FamilyRow, { id?: string; name: string }>;
      memberships: Table<MembershipRow<Role>, MembershipRow<Role>>;
      invites: Table<
        InviteRow,
        {
          token?: string;
          family_id: string;
          created_by: string | null;
          expires_at?: string;
          accepted_by?: string | null;
          accepted_at?: string | null;
        }
      >;
    };
    Views: { [_ in never]: never };
    Functions: {
      mcp_write_confirmation: {
        Args: { reference: string; proof?: string; decision?: string };
        Returns: Json;
      };
      mcp_list_todos: {
        Args: { secret: string; page_size?: number; after_id?: string };
        Returns: Json;
      };
      mcp_list_shopping_items: {
        Args: { secret: string; page_size?: number; after_id?: string };
        Returns: Json;
      };
      agent_read: {
        Args: { input?: Json };
        Returns: Json;
      };
      chat_page: {
        Args: { input?: Json };
        Returns: Json;
      };
      chat_command: {
        Args: { operation: string; input?: Json };
        Returns: Json;
      };
      agent_command: {
        Args: { operation: string; input?: Json };
        Returns: Json;
      };
      cart_category_command: {
        Args: { operation: string; input?: Json };
        Returns: Json;
      };
      agent_cleanup: {
        Args: { worker_secret: string; operation: string; input?: Json };
        Returns: Json;
      };
      withdraw_account: { Args: Record<string, never>; Returns: undefined };
      change_member_role: {
        Args: { member_id: string; member_role: Role };
        Returns: undefined;
      };
      save_frequent_cart_override: { Args: { payload: Json }; Returns: Json };
      frequent_cart_items: { Args: Record<string, never>; Returns: CartRow[] };
      undo_cart_restock: { Args: { token: string }; Returns: Json };
      write_project_budget: { Args: { payload: Json }; Returns: string };
      read_project_list_links: {
        Args: { project_id_input: string };
        Returns: { list_id: string; choice_id: string | null }[];
      };
      transfer_project_list: {
        Args: { payload: Json; operation: string };
        Returns: Json;
      };
      write_project_choice: { Args: { payload: Json }; Returns: string };
      write_project_candidate: { Args: { payload: Json }; Returns: string };
      write_project_list: { Args: { payload: Json }; Returns: string };
      write_project_module: { Args: { payload: Json }; Returns: string };
      write_project_decision_opinion: {
        Args: { payload: Json };
        Returns: string;
      };
      // reorder_areas uses projectId and areaIds, and returns the project ID.
      write_project: { Args: { payload: Json }; Returns: string };
      write_todo: { Args: { payload: Json }; Returns: string };
      write_cart: { Args: { payload: Json }; Returns: Json };
      write_inventory: { Args: { payload: Json }; Returns: string };
      write_inventory_meta: { Args: { payload: Json }; Returns: undefined };
      morning_briefing_command: {
        Args: { input?: Json; operation: string };
        Returns: Json;
      };
      notification_worker: {
        Args: { worker_secret: string; operation: string; input?: Json };
        Returns: Json;
      };
      save_event: {
        Args: {
          event_recurrence?: string | null;
          occurrence_date?: string | null;
          edit_scope?: string | null;
          event_id: string | null;
          event_title: string;
          event_place: string;
          event_memo: string;
          event_category_id: string;
          event_visibility: string;
          event_start_date: string;
          event_end_date: string;
          event_start_time: string | null;
          event_end_time: string | null;
          event_is_all_day: boolean;
          event_remind_before?: number | null;
          event_kind?: string;
          event_dday_style?: string;
          event_celebrate_message?: string;
        };
        Returns: string;
      };
      save_notification_settings: {
        Args: { push_enabled: boolean; morning_summary_time: string };
        Returns: undefined;
      };
      save_amount_format: {
        Args: { amount_format: string };
        Returns: undefined;
      };
      home_project_deadlines: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      save_home_settings: {
        Args: {
          home_view: string;
          upcoming_enabled: boolean;
          project_deadlines_enabled?: boolean;
          upcoming_count: number;
        };
        Returns: undefined;
      };
      dismiss_dday_card: { Args: { event_id: string }; Returns: undefined };
      delete_event: {
        Args: {
          event_id: string;
          occurrence_date?: string | null;
          edit_scope?: string | null;
        };
        Returns: undefined;
      };
      save_event_category: {
        Args: {
          category_id: string | null;
          category_name: string;
          category_color: string;
          category_sort_order: number;
        };
        Returns: string;
      };
      delete_event_category: {
        Args: { category_id: string };
        Returns: undefined;
      };
      complete_profile: {
        Args: {
          display_name: string;
          terms_accepted: boolean;
          privacy_accepted: boolean;
        };
        Returns: undefined;
      };
      create_family: { Args: { family_name: string }; Returns: string };
      create_invite: { Args: Record<string, never>; Returns: Json };
      preview_invite: { Args: { invite_token: string }; Returns: Json };
      accept_invite: { Args: { invite_token: string }; Returns: string };
      family_members: {
        Args: Record<string, never>;
        Returns: { user_id: string; display_name: string; role: Role }[];
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
