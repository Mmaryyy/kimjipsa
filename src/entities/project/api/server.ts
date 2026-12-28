import "server-only";
import { addDays, format, parseISO } from "date-fns";
import { z } from "zod";
import {
  projectListCommand,
  type ProjectListCommand,
} from "../model/project-list.schema";
import {
  readMockLists,
  saveMockListPhoto,
  writeMockList,
} from "./list-mock.server";
import { ApiError } from "@/shared/api";
import {
  createServerSupabaseClient,
  mockContext,
  mockJson,
  throwDatabaseError,
} from "@/shared/server";
import {
  projectCommand,
  projectBudgetCommand,
  projectChoiceCommand,
  type ProjectChoiceCommand,
  type ProjectBudgetCommand,
  projectId,
  projectModuleCommand,
  type ProjectCommand,
  type ProjectModuleCommand,
  taskStatuses,
} from "../model/project.schema";
import {
  projectOverdue,
  projectProgress,
  upcomingTasks,
} from "../model/progress.utils";
import { projectToday } from "../model/project-date.utils";
import {
  clearMockProjectLinks,
  writeProjectChoiceMock,
  writeProjectModuleMock,
  type CreateProjectMockEvent,
} from "./module-mock.server";
import {
  projectMock,
  writeProjectMock,
  writeProjectBudgetMock,
} from "./mock.server";
import {
  areaRow,
  candidateRecipientRow,
  candidateVoteRow,
  decisionRow,
  reservationRow,
  itineraryRow,
  milestoneRow,
  projectRow,
  projectListEntry,
  projectListRow,
  projectListItemRow,
  projectPhotoRow,
  taskRow,
  expenseRow,
  homeDeadlineRow,
  type HomeDeadline,
  type ProjectDetail,
  type ProjectList,
} from "./type";

export const projectWriteErrors = {
  project_task_has_choice: [409, "후보가 연결된 할 일은 삭제할 수 없어요."],
  project_reservation_has_payment: [
    409,
    "결제 기록이 남아 있는 예약은 삭제할 수 없어요.",
  ],
  project_reservation_whole_won: [
    400,
    "예약 금액은 정수 원으로 입력해 주세요.",
  ],
  unauthorized: [401, "로그인이 필요해요."],
  family_required: [403, "가정에 먼저 참여해 주세요."],
  choices_reload_required: [409, "화면을 새로고침한 뒤 다시 시도해 주세요."],
  state_conflict: [
    409,
    "다른 변경이 있어요. 새로고침한 뒤 다시 시도해 주세요.",
  ],
  invalid_photo: [400, "사진은 10장까지 추가할 수 있어요."],
  project_not_found: [404, "프로젝트 항목을 찾을 수 없어요."],
  photo_upload_failed: [502, "사진을 올리지 못했어요. 다시 시도해 주세요."],
  project_columns_in_use: [
    400,
    "입력된 칸 값과 맞지 않는 옵션이나 유형이에요.",
  ],
  invalid_project: [400, "프로젝트 항목의 입력을 확인해 주세요."],
} as const;

export async function projectContext() {
  const client = await createServerSupabaseClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user)
    throw new ApiError("unauthorized", projectWriteErrors.unauthorized[1], 401);
  const membership = await client
    .from("memberships")
    .select("family_id")
    .eq("user_id", user.id)
    .maybeSingle();
  throwDatabaseError(membership.error);
  if (!membership.data)
    throw new ApiError(
      "family_required",
      projectWriteErrors.family_required[1],
      403,
    );
  return { client, familyId: membership.data.family_id };
}

function budgetReservation({
  id,
  title,
  status,
  total_amount,
  paid_amount,
  payment_deadline,
}: z.infer<typeof reservationRow>) {
  return { id, title, status, total_amount, paid_amount, payment_deadline };
}

async function allRows<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: T[] | null;
    error: { message: string; code?: string } | null;
  }>,
) {
  const rows: T[] = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await page(offset, offset + size - 1);
    throwDatabaseError(error);
    rows.push(...(data ?? []));
    if (!data || data.length < size) return rows;
  }
}

const summaryTask = z.object({
  project_id: projectId,
  title: z.string(),
  status: z.enum(taskStatuses),
  due_on: z.iso.date().nullable(),
});

export async function listProjects(): Promise<ProjectList> {
  const mock = await mockContext();
  const mockFamily = mock && (await mockJson("family"));
  const { projects, tasks, familyId } =
    mock && mockFamily
      ? {
          ...projectMock(mock.values, mockFamily.members),
          familyId: mockFamily.id,
        }
      : await readList();
  const byProject = Map.groupBy(tasks, (task) => task.project_id);
  const today = projectToday();
  return {
    familyId,
    entries: projects.map((project) => {
      const items = byProject.get(project.id) ?? [];
      const next = upcomingTasks(items, today)[0];
      return projectListEntry.parse({
        project,
        progress: projectProgress(items),
        overdue: projectOverdue(items, today),
        next: next && { title: next.title, due_on: next.due_on },
      });
    }),
  };
}

async function readList() {
  const { client, familyId } = await projectContext();
  const [projects, tasks] = await Promise.all([
    allRows((from, to) =>
      client
        .from("projects")
        .select("*")
        .eq("family_id", familyId)
        .order("sort_order")
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) =>
      client
        .from("project_tasks")
        .select("project_id,title,status,due_on")
        .eq("family_id", familyId)
        .order("id")
        .range(from, to),
    ),
  ]);
  return {
    familyId,
    projects: projectRow.array().parse(projects),
    tasks: summaryTask.array().parse(tasks),
  };
}

export async function readHomeDeadlines(): Promise<HomeDeadline[]> {
  const mock = await mockContext();
  if (!mock) {
    const { client } = await projectContext();
    const { data, error } = await client.rpc("home_project_deadlines");
    throwDatabaseError(error, projectWriteErrors);
    return z.array(homeDeadlineRow).parse(data);
  }

  const { members } = await mockJson("family");
  const store = projectMock(mock.values, members);
  const today = projectToday();
  const end = format(addDays(parseISO(today), 6), "yyyy-MM-dd");
  const rows: HomeDeadline[] = [];
  for (const project of store.projects) {
    if (project.status !== "active") continue;
    const push = (
      id: string,
      title: string,
      kind: HomeDeadline["kind"],
      date: string | null,
      assigneeKind: HomeDeadline["assigneeKind"] = null,
      assigneeId: string | null = null,
    ) => {
      if (date && date >= today && date <= end)
        rows.push({
          id,
          projectId: project.id,
          projectTitle: project.title,
          title,
          kind,
          date,
          assigneeKind,
          assigneeId,
        });
    };
    for (const task of store.tasks) {
      if (task.project_id === project.id && task.status !== "done")
        push(
          task.id,
          task.title,
          "task",
          task.due_on,
          task.assignee_kind,
          task.assignee_id,
        );
    }
    for (const decision of store.decisions) {
      if (
        project.modules.includes("decisions") &&
        decision.project_id === project.id &&
        !decision.task_id &&
        decision.status === "discussing"
      )
        push(decision.id, decision.question, "decision", decision.due_on);
    }
    for (const reservation of store.reservations) {
      if (
        !project.modules.includes("reservations") ||
        reservation.project_id !== project.id ||
        reservation.status === "cancelled"
      )
        continue;
      push(
        reservation.id,
        reservation.title,
        "reservation_cancel",
        reservation.cancel_deadline,
      );
      if ((reservation.total_amount ?? 0) > (reservation.paid_amount ?? 0))
        push(
          reservation.id,
          reservation.title,
          "reservation_payment",
          reservation.payment_deadline,
        );
    }
  }
  return rows
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.kind.localeCompare(b.kind) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, 5);
}

export async function readProject(rawId: string): Promise<ProjectDetail> {
  const id = projectId.parse(rawId);
  const mock = await mockContext();
  if (mock) {
    const family = await mockJson("family");
    const store = projectMock(mock.values, family.members);
    await clearMockProjectLinks(store);
    const project = store.projects.find((row) => row.id === id);
    if (!project)
      throw new ApiError(
        "project_not_found",
        projectWriteErrors.project_not_found[1],
        404,
      );
    return {
      familyId: family.id,
      ...readMockLists(store, id),
      project,
      budgetReservations: project.modules.includes("budget")
        ? store.reservations
            .filter((row) => row.project_id === id)
            .map(budgetReservation)
        : [],
      expenses: project.modules.includes("budget")
        ? store.expenses.filter((row) => row.project_id === id)
        : [],
      areas: store.areas
        .filter((row) => row.project_id === id)
        .sort((a, b) => a.sort_order - b.sort_order),
      milestones: store.milestones.filter((row) => row.project_id === id),
      tasks: store.tasks.filter((row) => row.project_id === id),
      members: family.members.filter(
        ({ user_id }) => !mock.values.has(`withdrawn:${user_id}`),
      ),
      decisions: project.modules.includes("decisions")
        ? store.decisions.filter((row) => row.project_id === id)
        : [],
      reservations: project.modules.includes("reservations")
        ? store.reservations.filter((row) => row.project_id === id)
        : [],
      itinerary: project.modules.includes("itinerary")
        ? store.itinerary.filter((row) => row.project_id === id)
        : [],
    };
  }

  const { client, familyId } = await projectContext();
  const project = await client
    .from("projects")
    .select("*")
    .eq("family_id", familyId)
    .eq("id", id)
    .maybeSingle();
  throwDatabaseError(project.error);
  if (!project.data)
    throw new ApiError(
      "project_not_found",
      projectWriteErrors.project_not_found[1],
      404,
    );
  const parsedProject = projectRow.parse(project.data);
  const modules = parsedProject.modules;
  const [
    areas,
    milestones,
    tasks,
    members,
    decisions,
    reservations,
    itinerary,
    lists,
    listItems,
    candidateRecipients,
    candidateVotes,
    photos,
    expenses,
    listLinks,
  ] = await Promise.all([
    allRows((from, to) =>
      client
        .from("project_areas")
        .select("*")
        .eq("family_id", familyId)
        .eq("project_id", id)
        .order("sort_order")
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) =>
      client
        .from("project_milestones")
        .select("*")
        .eq("family_id", familyId)
        .eq("project_id", id)
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) =>
      client
        .from("project_tasks")
        .select("*")
        .eq("family_id", familyId)
        .eq("project_id", id)
        .order("id")
        .range(from, to),
    ),
    client.rpc("family_members"),
    modules.includes("decisions")
      ? allRows((from, to) =>
          client
            .from("project_decisions")
            .select(
              `
              id,project_id,question,status,due_on,options,final_choice,candidate_list_id,selected_candidate_id,decided_at,decided_by,area_id,task_id,
              opinions:project_decision_opinions(id,user_id,opinion)
            `,
            )
            .eq("family_id", familyId)
            .eq("project_id", id)
            .order("id")
            .range(from, to),
        )
      : [],
    modules.includes("reservations") || modules.includes("budget")
      ? allRows((from, to) =>
          client
            .from("project_reservations")
            .select("*")
            .eq("family_id", familyId)
            .eq("project_id", id)
            .order("starts_on")
            .order("id")
            .range(from, to),
        )
      : [],
    modules.includes("itinerary")
      ? allRows((from, to) =>
          client
            .from("project_itinerary")
            .select("*")
            .eq("family_id", familyId)
            .eq("project_id", id)
            .order("starts_on")
            .order("id")
            .range(from, to),
        )
      : [],
    modules.includes("lists") || modules.includes("decisions")
      ? allRows((from, to) =>
          client
            .from("project_lists")
            .select("*")
            .eq("family_id", familyId)
            .eq("project_id", id)
            .order("sort_order")
            .order("id")
            .range(from, to),
        )
      : [],
    modules.includes("lists") || modules.includes("decisions")
      ? allRows((from, to) =>
          client
            .from("project_list_items")
            .select("*,project_lists!inner(project_id)")
            .eq("family_id", familyId)
            .eq("project_lists.project_id", id)
            .order("sort_order")
            .order("id")
            .range(from, to),
        )
      : [],
    modules.includes("lists") || modules.includes("decisions")
      ? allRows((from, to) =>
          client
            .from("project_candidate_recipients")
            .select(
              "list_id,candidate_id,person_id,candidate:project_list_items!project_candidate_recipients_candidate_fkey!inner(project_lists!inner(project_id))",
            )
            .eq("family_id", familyId)
            .eq("candidate.project_lists.project_id", id)
            .order("list_id")
            .order("person_id")
            .range(from, to),
        )
      : [],
    modules.includes("lists") || modules.includes("decisions")
      ? allRows((from, to) =>
          client
            .from("project_candidate_votes")
            .select(
              "candidate_id,user_id,vote,candidate:project_list_items!project_candidate_votes_candidate_fkey!inner(project_lists!inner(project_id))",
            )
            .eq("family_id", familyId)
            .eq("candidate.project_lists.project_id", id)
            .order("candidate_id")
            .order("user_id")
            .range(from, to),
        )
      : [],
    modules.includes("lists") || modules.includes("decisions")
      ? allRows((from, to) =>
          client
            .from("project_photos")
            .select(
              "id,item_id,sort_order,project_list_items!inner(project_lists!inner(project_id))",
            )
            .eq("family_id", familyId)
            .eq("project_list_items.project_lists.project_id", id)
            .eq("is_ready", true)
            .order("sort_order")
            .order("created_at")
            .order("id")
            .range(from, to),
        )
      : [],
    modules.includes("budget")
      ? allRows((from, to) =>
          client
            .from("project_expenses")
            .select("*")
            .eq("family_id", familyId)
            .eq("project_id", id)
            .order("paid_on", { nullsFirst: true })
            .order("planned_on")
            .order("id")
            .range(from, to),
        )
      : [],
    client.rpc("read_project_list_links", { project_id_input: id }),
  ]);
  throwDatabaseError(members.error);
  throwDatabaseError(listLinks.error);
  return {
    familyId,
    project: parsedProject,
    areas: areaRow.array().parse(areas),
    milestones: milestoneRow.array().parse(milestones),
    tasks: taskRow.array().parse(tasks),
    members: members.data ?? [],
    decisions: decisionRow.array().parse(decisions),
    reservations: modules.includes("reservations")
      ? reservationRow.array().parse(reservations)
      : [],
    budgetReservations: modules.includes("budget")
      ? reservationRow.array().parse(reservations).map(budgetReservation)
      : [],
    itinerary: itineraryRow.array().parse(itinerary),
    lists: projectListRow.array().parse(
      lists.map((list) => ({
        ...list,
        choice_id:
          listLinks.data?.find((link) => link.list_id === list.id)?.choice_id ??
          null,
      })),
    ),
    listItems: projectListItemRow.array().parse(listItems),
    candidateRecipients: candidateRecipientRow
      .array()
      .parse(candidateRecipients),
    candidateVotes: candidateVoteRow.array().parse(candidateVotes),
    photos: projectPhotoRow.array().parse(photos),
    expenses: expenseRow.array().parse(expenses),
  };
}

function isModuleCommand(
  command: ProjectCommand,
): command is ProjectModuleCommand {
  return projectModuleCommand.safeParse(command).success;
}

function isListCommand(command: ProjectCommand): command is ProjectListCommand {
  return projectListCommand.safeParse(command).success;
}

function isBudgetCommand(
  command: ProjectCommand,
): command is ProjectBudgetCommand {
  return projectBudgetCommand.safeParse(command).success;
}

function isChoiceCommand(
  command: ProjectCommand,
): command is ProjectChoiceCommand {
  return projectChoiceCommand.safeParse(command).success;
}

export async function writeProject(
  raw: unknown,
  createMockEvent: CreateProjectMockEvent,
) {
  const command = projectCommand.parse(raw);
  const mock = await mockContext();
  if (mock) {
    const { members } = await mockJson("family");
    const store = projectMock(mock.values, members);
    if (isBudgetCommand(command))
      return {
        id: writeProjectBudgetMock(
          store,
          command,
          members.map((member) => member.user_id),
        ),
      };
    const actor = members[mock.perspective]!.user_id;
    if (command.action === "send_list_to_choice") {
      const key = `project-transfer:${actor}:${command.projectId}:${command.transferId}`;
      const previous = mock.values.get(key) as
        { request: string; id: string } | undefined;
      const request = JSON.stringify(command);
      if (previous) {
        if (previous.request !== request)
          throw new ApiError(
            "state_conflict",
            projectWriteErrors.state_conflict[1],
            409,
          );
        return { id: previous.id };
      }
      const data = readMockLists(store, command.projectId);
      const list = data.lists.find(
        ({ id, kind, choice_id }) =>
          id === command.listId && kind === "candidates" && !choice_id,
      );
      const sourceItems = data.listItems.filter(
        ({ id, list_id }) =>
          list_id === command.listId && command.itemIds.includes(id),
      );
      if (
        !list ||
        sourceItems.length !== command.itemIds.length ||
        !store.projects.some(
          ({ id, modules }) =>
            id === command.projectId && modules.includes("decisions"),
        )
      )
        throw new ApiError(
          "project_not_found",
          projectWriteErrors.project_not_found[1],
          404,
        );
      const activeMembers = members.filter(
        ({ user_id }) => !mock.values.has(`withdrawn:${user_id}`),
      );
      if (
        !activeMembers.some(({ user_id }) => user_id === actor) ||
        (command.item.area_id &&
          !store.areas.some(
            ({ id, project_id }) =>
              id === command.item.area_id && project_id === command.projectId,
          ))
      )
        throw new ApiError(
          "invalid_project",
          projectWriteErrors.invalid_project[1],
          400,
        );
      const taskId = writeProjectMock(
        store,
        {
          action: "save_task",
          projectId: command.projectId,
          item: command.item,
        },
        actor,
        activeMembers.map(({ user_id }) => user_id),
      );
      const id = writeProjectChoiceMock(
        store,
        {
          action: "save_choice",
          projectId: command.projectId,
          item: {
            task_id: taskId,
            question: command.item.title,
            area_id: command.item.area_id,
            due_on: command.item.due_on,
          },
        },
        activeMembers,
        actor,
      );
      const targetList = store.lists.find(({ id: listId }) =>
        store.decisions.some(
          (choice) => choice.id === id && choice.candidate_list_id === listId,
        ),
      )!;
      targetList.columns = structuredClone(list.columns);
      for (const source of sourceItems) {
        const candidateId = crypto.randomUUID();
        store.listItems.push({
          ...structuredClone(source),
          tags: [],
          done_tags: [],
          id: candidateId,
          list_id: targetList.id,
          status: "candidate",
        });
        for (const photo of data.photos.filter(
          ({ item_id }) => item_id === source.id,
        )) {
          const files = store.photoFiles.get(photo.id);
          if (files)
            saveMockListPhoto(
              store,
              command.projectId,
              targetList.id,
              candidateId,
              files,
            );
        }
      }
      mock.values.set(key, { request, id });
      return { id };
    }
    if (isChoiceCommand(command))
      return {
        id: writeProjectChoiceMock(
          store,
          command,
          members.filter(
            ({ user_id }) => !mock.values.has(`withdrawn:${user_id}`),
          ),
          actor,
        ),
      };
    if (isListCommand(command))
      return { id: writeMockList(store, command, actor) };
    if (isModuleCommand(command))
      return {
        id: await writeProjectModuleMock(
          store,
          command,
          members.filter(
            ({ user_id }) => !mock.values.has(`withdrawn:${user_id}`),
          ),
          actor,
          createMockEvent,
        ),
      };
    return {
      id: writeProjectMock(
        store,
        command,
        actor,
        members.map((member) => member.user_id),
      ),
    };
  }
  const { client } = await projectContext();
  if (command.action === "send_list_to_choice") {
    const invoke = async (operation: "prepare" | "finish" | "cancel") => {
      const result = await client.rpc("transfer_project_list", {
        payload: command,
        operation,
      });
      throwDatabaseError(result.error, projectWriteErrors);
      return result.data;
    };
    const prepared = z
      .union([
        z.object({ id: projectId }),
        z.object({
          photos: z.array(
            z.object({
              original: z.string(),
              thumb: z.string(),
              destination: z.string(),
              thumbnail: z.string(),
            }),
          ),
        }),
      ])
      .parse(await invoke("prepare"));
    if ("id" in prepared) return prepared;
    const storage = client.storage.from("project-photos");
    try {
      for (const photo of prepared.photos) {
        for (const [source, destination] of [
          [photo.original, photo.destination],
          [photo.thumb, photo.thumbnail],
        ]) {
          const download = await storage.download(source);
          if (download.error || !download.data)
            throw new Error("source photo unavailable");
          const upload = await storage.upload(destination, download.data, {
            contentType: "image/jpeg",
          });
          if (
            upload.error &&
            upload.error.status !== 409 &&
            upload.error.statusCode !== "409" &&
            !(
              "code" in upload.error &&
              upload.error.code === "ResourceAlreadyExists"
            )
          )
            throw upload.error;
        }
      }
    } catch {
      const canceled = z
        .object({ id: projectId.optional() })
        .parse(await invoke("cancel"));
      if (canceled.id) return { id: canceled.id };
      throw new ApiError(
        "photo_upload_failed",
        projectWriteErrors.photo_upload_failed[1],
        502,
      );
    }
    try {
      return z.object({ id: projectId }).parse(await invoke("finish"));
    } catch (error) {
      const canceled = z
        .object({ id: projectId.optional() })
        .parse(await invoke("cancel"));
      if (canceled.id) return { id: canceled.id };
      throw error;
    }
  }
  if (
    (isChoiceCommand(command) ||
      isListCommand(command) ||
      command.action === "save_project") &&
    !(
      raw &&
      typeof raw === "object" &&
      "choicesContract" in raw &&
      raw.choicesContract === true &&
      "projectUnifyContract" in raw &&
      raw.projectUnifyContract === true
    )
  )
    throw new ApiError(
      "choices_reload_required",
      "화면을 새로고침한 뒤 다시 시도해 주세요.",
      409,
    );
  const rpc =
    isChoiceCommand(command) ||
    isListCommand(command) ||
    (command.action === "save_task" && command.choiceId !== undefined)
      ? "write_project_choice"
      : isBudgetCommand(command)
        ? "write_project_budget"
        : isModuleCommand(command)
          ? "write_project_module"
          : "write_project";
  const opinionCommand =
    command.action === "save_decision_opinion" ||
    command.action === "set_decision_opinion_reaction";
  const { data, error } = await client.rpc(
    opinionCommand ? "write_project_decision_opinion" : rpc,
    {
      payload: {
        ...command,
        choicesContract: true,
        projectUnifyContract: true,
      },
    },
  );
  if (error?.message === "project_columns_in_use" && error.details) {
    throw new ApiError(
      error.message,
      `기존 칸 값을 먼저 수정해 주세요. 해당 항목은 ${error.details}예요.`,
      400,
    );
  }
  throwDatabaseError(error, projectWriteErrors);
  return { id: projectId.parse(data) };
}
