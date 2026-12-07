-- OPERATOR-ONLY DATA CLEANUP. NOT a schema migration. Never run automatically.
-- Pause the app/AI/notification writers and obtain a fresh export first.
-- Execute the WHOLE file once in Supabase SQL Editor. Any error => ROLLBACK, do not skip guards.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(hashtextextended('9b01ae1f-9c19-496c-a21d-6b286e3558a8',8));

-- Source snapshot date fields were serialized as KST midnight in UTC.
-- Normalize starts_on/target_on/due_on to Asia/Seoul YYYY-MM-DD before typed comparison.
-- The source JSON is unchanged. Confirm these dates against live SELECTs before running.
create temp table cleanup_expected(table_name text primary key, rows jsonb not null) on commit drop;
insert into cleanup_expected values ('project_decisions',$snapshot$
[
  {
    "id": "6b9d3c79-d5ed-430e-b0a2-f0346dbf52d2",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "여행 희망지",
    "status": "discussing",
    "due_on": null,
    "options": "",
    "final_choice": "",
    "source_ref": null,
    "candidate_list_id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "f4fa5d3c-faae-4a9e-aed9-b37df0db5121",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "식당 후보",
    "status": "discussing",
    "due_on": null,
    "options": "",
    "final_choice": "",
    "source_ref": null,
    "candidate_list_id": "9fc6cfd5-6c71-8818-883f-34eea951e54a",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "d8963e0a-3ba2-4c72-96e4-bc920e93836b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "스냅 레퍼런스",
    "status": "discussing",
    "due_on": null,
    "options": "",
    "final_choice": "",
    "source_ref": null,
    "candidate_list_id": "ed47a81d-f40f-8d30-8a2e-2410ce770c2f",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "821c1207-17c1-469f-a510-fe85a2b29813",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "답례품 후보",
    "status": "discussing",
    "due_on": null,
    "options": "",
    "final_choice": "",
    "source_ref": null,
    "candidate_list_id": "f31eb60d-56c3-8a74-8ba3-d8eb72df59b3",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "12b93863-7c59-8a37-88db-e0c96644776c",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "연차·경조휴가 및 증빙 확인",
    "status": "discussing",
    "due_on": "2026-11-30",
    "options": "wedd 참고: 동생 부부는 연차 사용 불가\nwedd 영역: 전체 계획",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-2",
    "candidate_list_id": "218ab4ef-9f05-4ecf-a24b-d80adfbd732b",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "5447f206-ad1a-8f76-86d5-95d3dc930563",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "결혼 기념 가족 식사",
    "status": "discussing",
    "due_on": null,
    "options": "wedd 참고: 원본: 상견례와 별도로 최소 한 번 더 가족 식사. 날짜·인원 미정\nwedd 영역: 가족 식사",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-6",
    "candidate_list_id": "de78a80d-7231-409d-9686-0a9dea46a898",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "775750e7-ce87-8ade-817a-8b40e175c55c",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "전체 예산과 비용 분담",
    "status": "discussing",
    "due_on": "2026-11-30",
    "options": "wedd 참고: 예산 상한·분담 비율·복지카드 정산 방식 합의\nwedd 영역: 전체 계획",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-1",
    "candidate_list_id": "18921bfb-03e8-4666-ad79-062b933c269d",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "7ab20541-4458-8101-8ef8-4f3fd8ef25fd",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "혼인신고·웨딩밴드·소식 전달",
    "status": "discussing",
    "due_on": "2026-12-31",
    "options": "wedd 참고: 필요 여부와 시기부터 결정\nwedd 영역: 기타",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-7",
    "candidate_list_id": "34794707-5934-40f6-b0b5-45235e46ffbd",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "7e10a3b4-252f-88ca-8756-aa7eaf5a93eb",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "19일의 여행 루트",
    "status": "discussing",
    "due_on": "2026-12-31",
    "options": "프랑스 · 이탈리아 · 스페인 · 포르투갈\nwedd 참고: 국가와 체류 일수 미정. 프랑스 오랑주리 미술관 희망(모네의 수련 연작)\nwedd 영역: 신혼여행",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-3",
    "candidate_list_id": "99bd17fd-fdbb-4936-b877-2acde2e63ab7",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "c7ba62cb-0e8b-863f-8b76-9837de3d3554",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "상견례 날짜",
    "status": "discussing",
    "due_on": "2027-02-28",
    "options": "2027.03.27 또는 04.03\nwedd 참고: 광주 가족의 추위·장거리 이동, 할머니 건강을 고려해 안산 인근 우선\nwedd 영역: 상견례",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-5",
    "candidate_list_id": "a3793403-be76-49bf-b59e-ccea11cc319b",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "f1b925bd-849f-8622-83e7-691f1baa36ee",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "스냅 지역과 촬영 콘셉트",
    "status": "discussing",
    "due_on": "2026-12-31",
    "options": "강원도 VS 제주도\nwedd 참고: 2027.02.27~03.01, 2박 3일 / 동생 부부 촬영\nwedd 영역: 웨딩스냅",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-4",
    "candidate_list_id": "d794e6ff-3a3e-4fbe-a572-983000b0d334",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  },
  {
    "id": "f4b08cbc-a523-8194-8847-e259863596d5",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "question": "답례품 최종 선택",
    "status": "discussing",
    "due_on": "2027-04-15",
    "options": "꿀 / 꿀·견과류 외\nwedd 참고: 원본 단가와 링크 보존. 가격은 현재가 아님, 구매 전 재확인\nwedd 영역: 기타",
    "final_choice": "",
    "source_ref": "wedd:records/seed-decisions-8",
    "candidate_list_id": "562c2c3a-2c8b-42f3-a792-100329611c90",
    "selected_candidate_id": null,
    "area_id": null,
    "task_id": null,
    "decided_at": null,
    "decided_by": null
  }
]
$snapshot$::jsonb);
insert into cleanup_expected values ('project_decision_opinions',$snapshot$
[
  {
    "id": "a9d492fe-1ccf-849d-86e4-cc28a26b0cf8",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "decision_id": "12b93863-7c59-8a37-88db-e0c96644776c",
    "user_id": "5ad630b1-2cf5-4d41-a41a-01e528cb0bce",
    "opinion": "경조휴가 5일",
    "source_ref": "wedd:records/seed-decisions-2/opinions/hyerim"
  }
]
$snapshot$::jsonb);
insert into cleanup_expected values ('project_lists',$snapshot$
[
  {
    "id": "9fc6cfd5-6c71-8818-883f-34eea951e54a",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "식당 후보",
    "columns": [
      {
        "key": "55d8071d-925b-855d-8d00-46792c8f2768",
        "type": "select",
        "label": "행사",
        "options": [
          "상견례",
          "가족 식사"
        ]
      },
      {
        "key": "0f2ef4f9-1d64-8442-8711-0bd8552061b6",
        "type": "text",
        "label": "주소",
        "options": []
      },
      {
        "key": "c31ddb93-cc27-8e17-89f3-81b8ffe828ed",
        "type": "text",
        "label": "메뉴",
        "options": []
      },
      {
        "key": "dfd046d6-d808-88db-8097-bfe85eaa75cc",
        "type": "text",
        "label": "주차 / 엘리베이터 / 개별실",
        "options": []
      }
    ],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 2,
    "source_ref": "wedd:lists/restaurants"
  },
  {
    "id": "f31eb60d-56c3-8a74-8ba3-d8eb72df59b3",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "답례품 후보",
    "columns": [
      {
        "key": "92167054-579b-8dc0-8a16-27824ab18c7c",
        "type": "text",
        "label": "가격 범위 / 포장 정보",
        "options": []
      }
    ],
    "tags": [],
    "quantity_list_id": "238bfe8f-faef-802b-8ba0-e3c90fbcbe4b",
    "quantity_tag_key": "4cc1f450-483c-850e-8277-83621e2676a7",
    "sort_order": 3,
    "source_ref": "wedd:lists/gifts"
  },
  {
    "id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "여행 희망지",
    "columns": [
      {
        "key": "b52cc8ce-706e-84ca-82a4-1ef0a6c50379",
        "type": "text",
        "label": "나라",
        "options": []
      },
      {
        "key": "6ee4a2d2-19da-8b16-8edf-60458054859b",
        "type": "number",
        "label": "숙박 일수",
        "options": []
      },
      {
        "key": "6f2a6d23-3643-8179-8ef7-9e3ad73031cd",
        "type": "select",
        "label": "여행 상태",
        "options": [
          "희망",
          "루트 포함",
          "보류"
        ]
      }
    ],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 4,
    "source_ref": "wedd:lists/travel"
  },
  {
    "id": "ed47a81d-f40f-8d30-8a2e-2410ce770c2f",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "스냅 레퍼런스",
    "columns": [
      {
        "key": "40262f38-d099-808b-8599-fb6c2dbb8af1",
        "type": "select",
        "label": "분류",
        "options": [
          "촬영 장소",
          "콘셉트",
          "의상",
          "헤어메이크업",
          "소품",
          "우천 대안"
        ]
      }
    ],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 5,
    "source_ref": "wedd:lists/references"
  },
  {
    "id": "218ab4ef-9f05-4ecf-a24b-d80adfbd732b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "연차·경조휴가 및 증빙 확인",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 6,
    "source_ref": null
  },
  {
    "id": "de78a80d-7231-409d-9686-0a9dea46a898",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "결혼 기념 가족 식사",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 7,
    "source_ref": null
  },
  {
    "id": "18921bfb-03e8-4666-ad79-062b933c269d",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "전체 예산과 비용 분담",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 8,
    "source_ref": null
  },
  {
    "id": "34794707-5934-40f6-b0b5-45235e46ffbd",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "혼인신고·웨딩밴드·소식 전달",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 9,
    "source_ref": null
  },
  {
    "id": "99bd17fd-fdbb-4936-b877-2acde2e63ab7",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "19일의 여행 루트",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 10,
    "source_ref": null
  },
  {
    "id": "a3793403-be76-49bf-b59e-ccea11cc319b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "상견례 날짜",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 11,
    "source_ref": null
  },
  {
    "id": "d794e6ff-3a3e-4fbe-a572-983000b0d334",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "스냅 지역과 촬영 콘셉트",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 12,
    "source_ref": null
  },
  {
    "id": "562c2c3a-2c8b-42f3-a792-100329611c90",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "kind": "candidates",
    "name": "답례품 최종 선택",
    "columns": [],
    "tags": [],
    "quantity_list_id": null,
    "quantity_tag_key": null,
    "sort_order": 13,
    "source_ref": null
  }
]
$snapshot$::jsonb);
insert into cleanup_expected values ('project_tasks',$snapshot$
[
  {
    "id": "339bdf65-4c44-8db3-8b0f-15305b4399d6",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "area_id": "c2c42d95-3026-861f-89a6-aa2e9ffc9f3b",
    "title": "경조휴가 조건 및 증빙 확인",
    "assignee_kind": "unassigned",
    "assignee_id": null,
    "status": "todo",
    "starts_on": "2026-11-01",
    "due_on": "2026-11-30",
    "depends_note": "",
    "memo": "11월",
    "completed_by": null,
    "completed_at": null,
    "source_ref": "wedd:records/seed-tasks-4"
  },
  {
    "id": "332da55a-aaff-833b-80cb-29c592c3f650",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "area_id": "165d75fd-faf7-8090-8f5b-c6ca65507ee5",
    "title": "결혼 기념 가족 식사 진행",
    "assignee_kind": "unassigned",
    "assignee_id": null,
    "status": "todo",
    "starts_on": null,
    "due_on": null,
    "depends_note": "",
    "memo": "날짜 미정",
    "completed_by": null,
    "completed_at": null,
    "source_ref": "wedd:records/seed-tasks-76"
  },
  {
    "id": "2da291b2-85ec-86c4-8fab-6419a2cdaf1e",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "area_id": "c2c42d95-3026-861f-89a6-aa2e9ffc9f3b",
    "title": "전체 결혼 예산 확정",
    "assignee_kind": "unassigned",
    "assignee_id": null,
    "status": "todo",
    "starts_on": "2026-11-01",
    "due_on": "2026-11-30",
    "depends_note": "",
    "memo": "11월",
    "completed_by": null,
    "completed_at": null,
    "source_ref": "wedd:records/seed-tasks-1"
  },
  {
    "id": "0b37e574-71ad-84a4-8e3e-12cac0891ffc",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "area_id": "3f6d51ef-105c-8aeb-8622-4107104b9cf3",
    "title": "혼인신고 시기 결정",
    "assignee_kind": "unassigned",
    "assignee_id": null,
    "status": "todo",
    "starts_on": "2026-11-01",
    "due_on": "2026-12-31",
    "depends_note": "",
    "memo": "11\\~12월",
    "completed_by": null,
    "completed_at": null,
    "source_ref": "wedd:records/seed-tasks-62"
  },
  {
    "id": "6988d618-d349-8a34-8cdc-7a452b11d9df",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "project_id": "7b8b88d8-7dbc-85b0-8165-aed70dc85197",
    "area_id": "3c16fc8c-078e-8b98-85b4-27a1f84009e6",
    "title": "전체 여행 루트 결정",
    "assignee_kind": "unassigned",
    "assignee_id": null,
    "status": "todo",
    "starts_on": "2026-12-01",
    "due_on": "2026-12-31",
    "depends_note": "",
    "memo": "12월",
    "completed_by": null,
    "completed_at": null,
    "source_ref": "wedd:records/seed-tasks-11"
  }
]
$snapshot$::jsonb);
insert into cleanup_expected values ('project_list_items',$snapshot$
[
  {
    "id": "5795e498-7b17-4529-b409-3b6dfadbeb37",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "562c2c3a-2c8b-42f3-a792-100329611c90",
    "title": "wedd 참고: 원본 단가와 링크 보존. 가격은 현재가 아님, 구매 전 재확인",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "76c61d10-3365-4692-a3ad-bacc8d633f0b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "562c2c3a-2c8b-42f3-a792-100329611c90",
    "title": "wedd 영역: 기타",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 2,
    "source_ref": null
  },
  {
    "id": "7413ef5c-c4a7-8141-8580-b515604a1577",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "ed47a81d-f40f-8d30-8a2e-2410ce770c2f",
    "title": "제주도",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "40262f38-d099-808b-8599-fb6c2dbb8af1": "촬영 장소"
    },
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": "wedd:records/a98d587a-d5a2-4854-90d7-fd01fd8b2f9b"
  },
  {
    "id": "eb933241-23e4-89f0-8707-313220f87484",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "ed47a81d-f40f-8d30-8a2e-2410ce770c2f",
    "title": "강원도",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "40262f38-d099-808b-8599-fb6c2dbb8af1": "촬영 장소"
    },
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": "wedd:records/ff87b22f-41cc-4375-aa3c-089b7bce9f3f"
  },
  {
    "id": "c27d1af3-446f-8ad3-8900-18ac3ff8a57e",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "f31eb60d-56c3-8a74-8ba3-d8eb72df59b3",
    "title": "꿀",
    "status": "candidate",
    "price": "9900",
    "links": [
      "https://noui.co.kr/product/%EB%88%84%EC%9D%B4-%ED%97%88%EB%8B%88-%EC%95%BC%EC%83%9D%ED%99%94%EA%BF%80-%EB%8B%A8%ED%92%88/11/category/47/display/1/"
    ],
    "values": {
      "92167054-579b-8dc0-8a16-27824ab18c7c": "₩9,900"
    },
    "tags": [],
    "done_tags": [],
    "memo": "200g.. 좀 작을 수 있음",
    "sort_order": 0,
    "source_ref": "wedd:records/seed-gifts-1"
  },
  {
    "id": "36044216-7cdb-8e0b-8cd1-c89dc40241c8",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "f31eb60d-56c3-8a74-8ba3-d8eb72df59b3",
    "title": "꿀, 견과류 외",
    "status": "candidate",
    "price": null,
    "links": [
      "https://naver.me/5XcfHSZI"
    ],
    "values": {
      "92167054-579b-8dc0-8a16-27824ab18c7c": "4000 ~ 5000"
    },
    "tags": [],
    "done_tags": [],
    "memo": "제품군 다양함",
    "sort_order": 1,
    "source_ref": "wedd:records/seed-gifts-2"
  },
  {
    "id": "6660d5b8-14b0-8bc9-899d-e45400e1d974",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "title": "오랑주리미술관",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "6f2a6d23-3643-8179-8ef7-9e3ad73031cd": "희망",
      "b52cc8ce-706e-84ca-82a4-1ef0a6c50379": "프랑스"
    },
    "tags": [],
    "done_tags": [],
    "memo": "모네의 수련",
    "sort_order": 0,
    "source_ref": "wedd:records/seed-travel-2"
  },
  {
    "id": "acc6cd25-fd2a-8a0a-87f1-cb0c9b07e79c",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "title": "로마",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "6f2a6d23-3643-8179-8ef7-9e3ad73031cd": "희망",
      "b52cc8ce-706e-84ca-82a4-1ef0a6c50379": "이탈리아"
    },
    "tags": [],
    "done_tags": [],
    "memo": "원본: 유적 관람",
    "sort_order": 1,
    "source_ref": "wedd:records/seed-travel-3"
  },
  {
    "id": "8f3b1600-2d48-85ea-8b76-d6bea92a1bce",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "title": "방문 도시 미정",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "6f2a6d23-3643-8179-8ef7-9e3ad73031cd": "희망",
      "b52cc8ce-706e-84ca-82a4-1ef0a6c50379": "스페인"
    },
    "tags": [],
    "done_tags": [],
    "memo": "가우디 건축물 구경하기. 특히 사그리아 파밀리다!",
    "sort_order": 2,
    "source_ref": "wedd:records/seed-travel-4"
  },
  {
    "id": "5d93e127-37e5-89d3-84ca-8b60036d8766",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "title": "리스본",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "6f2a6d23-3643-8179-8ef7-9e3ad73031cd": "희망",
      "b52cc8ce-706e-84ca-82a4-1ef0a6c50379": "포르투갈"
    },
    "tags": [],
    "done_tags": [],
    "memo": "원본 희망지",
    "sort_order": 3,
    "source_ref": "wedd:records/seed-travel-5"
  },
  {
    "id": "cb7af92e-6bc6-882c-83a5-60c559d7c69b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "5f2f263b-b9d4-844f-899e-4b53dd75486f",
    "title": "포르투",
    "status": "candidate",
    "price": null,
    "links": [],
    "values": {
      "6f2a6d23-3643-8179-8ef7-9e3ad73031cd": "희망",
      "b52cc8ce-706e-84ca-82a4-1ef0a6c50379": "포르투갈"
    },
    "tags": [],
    "done_tags": [],
    "memo": "원본 희망지",
    "sort_order": 4,
    "source_ref": "wedd:records/seed-travel-6"
  },
  {
    "id": "4f3862df-bd35-455c-a685-0645d0d04127",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "218ab4ef-9f05-4ecf-a24b-d80adfbd732b",
    "title": "wedd 참고: 동생 부부는 연차 사용 불가",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "c3adb08d-7a25-479e-b3b5-5f759d5f2b3f",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "218ab4ef-9f05-4ecf-a24b-d80adfbd732b",
    "title": "wedd 영역: 전체 계획",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "ace84faf-8013-4889-894b-66c8cd1929c2",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "de78a80d-7231-409d-9686-0a9dea46a898",
    "title": "wedd 참고: 원본: 상견례와 별도로 최소 한 번 더 가족 식사. 날짜·인원 미정",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "3f1788dc-4149-45c7-97c5-fb0a2516e500",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "de78a80d-7231-409d-9686-0a9dea46a898",
    "title": "wedd 영역: 가족 식사",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "536f0092-3c20-4ea8-b4eb-fd902dd5c7bd",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "18921bfb-03e8-4666-ad79-062b933c269d",
    "title": "wedd 참고: 예산 상한·분담 비율·복지카드 정산 방식 합의",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "9ed900cd-b0e4-4b30-b364-f6fc3915a06f",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "18921bfb-03e8-4666-ad79-062b933c269d",
    "title": "wedd 영역: 전체 계획",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "1cf32c2b-c0b1-4be5-bd69-a009ba87372b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "34794707-5934-40f6-b0b5-45235e46ffbd",
    "title": "wedd 참고: 필요 여부와 시기부터 결정",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "2531fd39-c88a-4e80-8837-1fbeff5e8ff8",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "34794707-5934-40f6-b0b5-45235e46ffbd",
    "title": "wedd 영역: 기타",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "d0d4adb5-b4a5-4c97-bfe1-0c846a698b7c",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "99bd17fd-fdbb-4936-b877-2acde2e63ab7",
    "title": "프랑스 · 이탈리아 · 스페인 · 포르투갈",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "36c51551-9590-45b9-998c-dd2cfe7d2f33",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "99bd17fd-fdbb-4936-b877-2acde2e63ab7",
    "title": "wedd 참고: 국가와 체류 일수 미정. 프랑스 오랑주리 미술관 희망(모네의 수련 연작)",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "1201ab9d-efaf-4f71-a564-fb167f4d246f",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "99bd17fd-fdbb-4936-b877-2acde2e63ab7",
    "title": "wedd 영역: 신혼여행",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 2,
    "source_ref": null
  },
  {
    "id": "90d80fc2-4974-457f-83a5-98a5bcc21f6b",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "a3793403-be76-49bf-b59e-ccea11cc319b",
    "title": "2027.03.27 또는 04.03",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "0b29f912-bd23-418e-8376-3a42adcfc7c0",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "a3793403-be76-49bf-b59e-ccea11cc319b",
    "title": "wedd 참고: 광주 가족의 추위·장거리 이동, 할머니 건강을 고려해 안산 인근 우선",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "bc40522b-98c9-46d2-88a1-4f0fdce4d1ef",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "a3793403-be76-49bf-b59e-ccea11cc319b",
    "title": "wedd 영역: 상견례",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 2,
    "source_ref": null
  },
  {
    "id": "2cb57389-3eba-477b-a26f-9884fa791df2",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "d794e6ff-3a3e-4fbe-a572-983000b0d334",
    "title": "강원도 VS 제주도",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  },
  {
    "id": "b6d80c32-334d-462c-9d30-96f0de4e7426",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "d794e6ff-3a3e-4fbe-a572-983000b0d334",
    "title": "wedd 참고: 2027.02.27~03.01, 2박 3일 / 동생 부부 촬영",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 1,
    "source_ref": null
  },
  {
    "id": "a4a98907-f0bb-4146-8207-acd9baa1c7f0",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "d794e6ff-3a3e-4fbe-a572-983000b0d334",
    "title": "wedd 영역: 웨딩스냅",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 2,
    "source_ref": null
  },
  {
    "id": "b48f5844-0cc9-47f5-85ab-64f730df6e6d",
    "family_id": "9b01ae1f-9c19-496c-a21d-6b286e3558a8",
    "list_id": "562c2c3a-2c8b-42f3-a792-100329611c90",
    "title": "꿀 / 꿀·견과류 외",
    "status": null,
    "price": null,
    "links": [],
    "values": {},
    "tags": [],
    "done_tags": [],
    "memo": "",
    "sort_order": 0,
    "source_ref": null
  }
]
$snapshot$::jsonb);

create temp table cleanup_task_map(decision_source text primary key,task_id uuid unique,task_title text,task_source text,new_memo text) on commit drop;
insert into cleanup_task_map(decision_source,task_id,task_title,task_source) values ('wedd:records/seed-decisions-2','339bdf65-4c44-8db3-8b0f-15305b4399d6','경조휴가 조건 및 증빙 확인','wedd:records/seed-tasks-4');
insert into cleanup_task_map(decision_source,task_id,task_title,task_source) values ('wedd:records/seed-decisions-6','332da55a-aaff-833b-80cb-29c592c3f650','결혼 기념 가족 식사 진행','wedd:records/seed-tasks-76');
insert into cleanup_task_map(decision_source,task_id,task_title,task_source) values ('wedd:records/seed-decisions-1','2da291b2-85ec-86c4-8fab-6419a2cdaf1e','전체 결혼 예산 확정','wedd:records/seed-tasks-1');
insert into cleanup_task_map(decision_source,task_id,task_title,task_source) values ('wedd:records/seed-decisions-7','0b37e574-71ad-84a4-8e3e-12cac0891ffc','혼인신고 시기 결정','wedd:records/seed-tasks-62');
insert into cleanup_task_map(decision_source,task_id,task_title,task_source) values ('wedd:records/seed-decisions-3','6988d618-d349-8a34-8cdc-7a452b11d9df','전체 여행 루트 결정','wedd:records/seed-tasks-11');

-- Lock the entire target project in a consistent order. The family lock serializes app RPCs.
do $$
declare
 project constant uuid:='7b8b88d8-7dbc-85b0-8165-aed70dc85197';
 family constant uuid:='9b01ae1f-9c19-496c-a21d-6b286e3558a8';
 expectation record; expected_rows jsonb; actual_rows jsonb;
begin
 if to_regprocedure('public.read_project_list_links(uuid)') is null then raise exception 'feature_migration_required'; end if;
 perform 1 from public.projects where id=project and family_id=family for update;
 if not found then raise exception 'wrong_project_or_family'; end if;
 if not exists(select from public.projects where id=project and family_id=family
   and modules=array['decisions','lists','reservations','itinerary','budget'])
 then raise exception 'project_modules_changed'; end if;
 perform 1 from public.project_decisions where project_id=project order by id for update;
 perform 1 from public.project_lists where project_id=project order by id for update;
 perform 1 from public.project_list_items where list_id in(select id from public.project_lists where project_id=project) order by id for update;
 perform 1 from public.project_tasks where project_id=project order by id for update;
 perform 1 from public.project_areas where project_id=project order by id for update;

 if (select count(*) from public.project_decisions where project_id=project)<>12
 or (select count(*) from public.project_lists where project_id=project and kind='candidates')<>12
 or (select count(*) from public.project_list_items i join public.project_lists l on l.id=i.list_id
   where l.project_id=project and l.kind='candidates')<>
   (select jsonb_array_length(rows) from cleanup_expected where table_name='project_list_items')
 then raise exception 'unexpected_counts_or_cleanup_already_applied'; end if;
 for expectation in select * from cleanup_expected order by table_name loop
   execute format('select coalesce(jsonb_agg(to_jsonb(e) order by e.id),''[]''::jsonb) from jsonb_populate_recordset(null::public.%I,$1) e',expectation.table_name)
     into expected_rows using expectation.rows;
   execute format('select coalesce(jsonb_agg(to_jsonb(a) order by a.id),''[]''::jsonb) from public.%I a where a.id in (select (v->>''id'')::uuid from jsonb_array_elements($1) v)',expectation.table_name)
     into actual_rows using expectation.rows;
   if expected_rows is distinct from actual_rows then raise exception 'snapshot_changed: %',expectation.table_name; end if;
 end loop;
 if exists(select from public.project_decisions where project_id=project and (status='decided' or task_id is not null or area_id is not null))
 or (select count(*) from public.project_decision_opinions o join public.project_decisions d on d.id=o.decision_id where d.project_id=project)<>1
 or exists(select from public.project_decision_opinion_reactions r join public.project_decision_opinions o on o.id=r.opinion_id join public.project_decisions d on d.id=o.decision_id where d.project_id=project)
 or exists(select from public.project_photos p join public.project_list_items i on i.id=p.item_id join public.project_lists l on l.id=i.list_id where l.project_id=project)
 or exists(select from public.project_candidate_votes v join public.project_list_items i on i.id=v.candidate_id join public.project_lists l on l.id=i.list_id where l.project_id=project)
 or exists(select from public.project_candidate_recipients r join public.project_lists l on l.id=r.list_id where l.project_id=project)
 then raise exception 'unexpected_user_input'; end if;
 if exists(select from public.project_tasks t join cleanup_task_map m on m.task_id=t.id
   where t.title is distinct from m.task_title or t.source_ref is distinct from m.task_source or t.project_id<>project or t.family_id<>family)
 or (select count(*) from public.project_tasks t join cleanup_task_map m on m.task_id=t.id)<>5
 then raise exception 'task_mapping_changed'; end if;
 -- Also validate the original quantity roster/tag, without changing its people.
 if not exists(select from public.project_lists g join public.project_lists r on r.id=g.quantity_list_id
   where g.project_id=project and g.source_ref='wedd:lists/gifts' and r.project_id=project and r.family_id=family
   and r.kind='people' and r.tags @> jsonb_build_array(jsonb_build_object('key',g.quantity_tag_key)))
 then raise exception 'gift_quantity_source_changed'; end if;
end $$;

-- Capture rows not intended to change; postchecks compare every field.
-- People, rosters, areas, other tasks and project metadata use CURRENT rows, not the old export.
create temp table cleanup_before on commit drop as
 select 'tasks'::text as kind,to_jsonb(t) as row from public.project_tasks t where project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197'
 union all
 select 'people',to_jsonb(i) from public.project_list_items i join public.project_lists l on l.id=i.list_id
 where l.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197' and l.kind='people'
 union all
 select 'kept_items',to_jsonb(i) from public.project_list_items i join public.project_lists l on l.id=i.list_id
 where l.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197' and l.source_ref in('wedd:lists/gifts','wedd:lists/travel','wedd:lists/references')
 union all
 select 'people_lists',to_jsonb(l) from public.project_lists l
 where l.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197' and l.kind='people'
 union all
 select 'areas',to_jsonb(a) from public.project_areas a where a.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197'
 union all
 select 'project',to_jsonb(p) from public.projects p where p.id='7b8b88d8-7dbc-85b0-8165-aed70dc85197';

-- Preserve exact question/options/final_choice plus source and author IDs; never summarize.
update cleanup_task_map m set new_memo=concat(
 t.memo,case when t.memo<>'' then E'\n\n' else '' end,
 '[고르기 원문 / ',d.source_ref,']',E'\n질문: ',d.question,
 E'\n후보·참고 원문:\n',d.options,E'\n기존 결과: ',d.final_choice,
 coalesce((select string_agg(E'\n의견 작성자: '||coalesce(u.display_name,'이름 미기록')||' (user_id: '||coalesce(o.user_id::text,'탈퇴한 구성원')||')'||
   E'\n의견 출처: '||coalesce(o.source_ref,'')||E'\n의견 원문: '||o.opinion,E'\n' order by o.id)
   from public.project_decision_opinions o left join public.users u on u.id=o.user_id where o.decision_id=d.id),''))
from public.project_tasks t,public.project_decisions d
where t.id=m.task_id and d.source_ref=m.decision_source and d.project_id=t.project_id;

do $$
begin
 if exists(select from cleanup_task_map where new_memo is null or char_length(new_memo)
   +(select count(*) from regexp_matches(new_memo,'[\U00010000-\U0010FFFF]','g'))>1000)
 then raise exception 'memo_exceeds_1000_do_not_truncate'; end if;
 if not exists(select from cleanup_task_map where decision_source='wedd:records/seed-decisions-2'
   and position('경조휴가 5일' in new_memo)>0 and position('5ad630b1-2cf5-4d41-a41a-01e528cb0bce' in new_memo)>0)
 then raise exception 'opinion_preservation_failed'; end if;
end $$;
update public.project_tasks t set memo=m.new_memo from cleanup_task_map m where t.id=m.task_id;

-- Keep the mapping in the result set after COMMIT; copy it to the operator's private records.
create temp table cleanup_result on commit drop as
 select d.source_ref as source,d.id as original_decision_id,d.candidate_list_id as original_list_id,
 m.task_id as target_id,'task_memo'::text as destination from public.project_decisions d
 join cleanup_task_map m on m.decision_source=d.source_ref
 union all
 select coalesce(d.source_ref,l.source_ref),d.id,d.candidate_list_id,
 case when l.source_ref in('wedd:lists/travel','wedd:lists/references') then l.id
 when l.source_ref='wedd:lists/gifts' then 'f4b08cbc-a523-8194-8847-e259863596d5'::uuid else d.id end,
 case when l.source_ref in('wedd:lists/travel','wedd:lists/references') then 'independent_list' else 'choice' end
 from public.project_decisions d join public.project_lists l on l.id=d.candidate_list_id
 where d.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197'
 and not exists(select from cleanup_task_map m where m.decision_source=d.source_ref);

-- Remove ONLY automatic decision rows first, leaving the original lists/items intact.
delete from public.project_decisions d using public.project_lists l
 where d.candidate_list_id=l.id and d.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197'
 and d.source_ref is null and l.source_ref in('wedd:lists/gifts','wedd:lists/travel','wedd:lists/references');

update public.project_decisions set candidate_list_id='f31eb60d-56c3-8a74-8ba3-d8eb72df59b3'
 where id='f4b08cbc-a523-8194-8847-e259863596d5' and source_ref='wedd:records/seed-decisions-8';
update public.project_lists set name='답례품 최종 선택'
 where id='f31eb60d-56c3-8a74-8ba3-d8eb72df59b3';
delete from public.project_decisions d using cleanup_task_map m where d.source_ref=m.decision_source
 and d.project_id='7b8b88d8-7dbc-85b0-8165-aed70dc85197';
delete from public.project_lists where id in(
 select original_list_id from cleanup_result where destination='task_memo' or source='wedd:records/seed-decisions-8');

delete from public.project_list_items where list_id in('a3793403-be76-49bf-b59e-ccea11cc319b','d794e6ff-3a3e-4fbe-a572-983000b0d334');
insert into public.project_list_items(family_id,list_id,title,status,sort_order,links,"values",tags,done_tags,memo)
values
 ('9b01ae1f-9c19-496c-a21d-6b286e3558a8','a3793403-be76-49bf-b59e-ccea11cc319b','2027.03.27','candidate',0,'{}','{}','{}','{}',''),
 ('9b01ae1f-9c19-496c-a21d-6b286e3558a8','a3793403-be76-49bf-b59e-ccea11cc319b','04.03','candidate',1,'{}','{}','{}','{}',''),
 ('9b01ae1f-9c19-496c-a21d-6b286e3558a8','d794e6ff-3a3e-4fbe-a572-983000b0d334','강원도','candidate',0,'{}','{}','{}','{}',''),
 ('9b01ae1f-9c19-496c-a21d-6b286e3558a8','d794e6ff-3a3e-4fbe-a572-983000b0d334','제주도','candidate',1,'{}','{}','{}','{}','');
-- Date/snap choices remain discussing; the snapshot guard already requires that status.

do $$
declare
 project constant uuid:='7b8b88d8-7dbc-85b0-8165-aed70dc85197'; b record; actual jsonb;
begin
 if (select count(*) from public.project_decisions where project_id=project)<>4
 or (select count(*) from public.project_lists where project_id=project and kind='candidates')<>6
 or (select count(*) from public.project_lists l where project_id=project and kind='candidates' and not exists(select from public.project_decisions d where d.candidate_list_id=l.id))<>2
 or (select count(*) from public.project_lists where project_id=project and kind='people')<>(select count(*) from cleanup_before where kind='people_lists')
 or (select count(*) from public.project_tasks where project_id=project)<>(select count(*) from cleanup_before where kind='tasks')
 or (select count(*) from public.project_areas where project_id=project)<>(select count(*) from cleanup_before where kind='areas')
 or (select count(*) from public.project_list_items i join public.project_lists l on l.id=i.list_id where l.project_id=project and l.kind='candidates')<>13
 or (select count(*) from public.project_list_items i join public.project_lists l on l.id=i.list_id
   where l.project_id=project and l.kind='people')<>(select count(*) from cleanup_before where kind='people')
 then raise exception 'cleanup_postcheck_counts'; end if;
 for b in select * from cleanup_before loop
   if b.kind='tasks' then
     select to_jsonb(t) into actual from public.project_tasks t where t.id=(b.row->>'id')::uuid;
     if (actual-'memo') is distinct from (b.row-'memo') or actual->>'memo' is distinct from coalesce((select new_memo from cleanup_task_map where task_id=(b.row->>'id')::uuid),b.row->>'memo')
     then raise exception 'task_fields_changed: %',b.row->>'id'; end if;
   elsif b.kind='people_lists' then
     select to_jsonb(l) into actual from public.project_lists l where l.id=(b.row->>'id')::uuid;
     if actual is distinct from b.row then raise exception 'roster_changed: %',b.row->>'id'; end if;
   elsif b.kind='areas' then
     select to_jsonb(a) into actual from public.project_areas a where a.id=(b.row->>'id')::uuid;
     if actual is distinct from b.row then raise exception 'area_changed: %',b.row->>'id'; end if;
   elsif b.kind='project' then
     select to_jsonb(p) into actual from public.projects p where p.id=(b.row->>'id')::uuid;
     if actual is distinct from b.row then raise exception 'project_changed'; end if;
   else
     select to_jsonb(i) into actual from public.project_list_items i where i.id=(b.row->>'id')::uuid;
     if actual is distinct from b.row then raise exception 'preserved_item_changed: %',b.row->>'id'; end if;
   end if;
 end loop;
 -- Verify original list fields, allowing only the explicitly approved gift name change.
 for b in select to_jsonb(e) as row from jsonb_populate_recordset(null::public.project_lists,
   (select rows from cleanup_expected where table_name='project_lists')) e
   where e.source_ref in('wedd:lists/gifts','wedd:lists/travel','wedd:lists/references','wedd:lists/restaurants')
 loop
   select to_jsonb(l) into actual from public.project_lists l where l.id=(b.row->>'id')::uuid;
   if actual is distinct from (case when b.row->>'source_ref'='wedd:lists/gifts' then jsonb_set(b.row,'{name}','"답례품 최종 선택"') else b.row end)
   then raise exception 'preserved_list_changed: %',b.row->>'id'; end if;
 end loop;
 for b in select to_jsonb(e) as row from jsonb_populate_recordset(null::public.project_decisions,
   (select rows from cleanup_expected where table_name='project_decisions')) e
   where e.source_ref in('wedd:records/seed-decisions-5','wedd:records/seed-decisions-4','wedd:records/seed-decisions-8')
     or e.candidate_list_id='9fc6cfd5-6c71-8818-883f-34eea951e54a'
 loop
   select to_jsonb(d) into actual from public.project_decisions d where d.id=(b.row->>'id')::uuid;
   if actual is distinct from (case when b.row->>'source_ref'='wedd:records/seed-decisions-8'
     then jsonb_set(b.row,'{candidate_list_id}','"f31eb60d-56c3-8a74-8ba3-d8eb72df59b3"') else b.row end)
   then raise exception 'preserved_decision_changed: %',b.row->>'id'; end if;
 end loop;
 if (select jsonb_agg(title order by sort_order,id) from public.project_list_items where list_id='a3793403-be76-49bf-b59e-ccea11cc319b') is distinct from '["2027.03.27","04.03"]'::jsonb
 or (select jsonb_agg(title order by sort_order,id) from public.project_list_items where list_id='d794e6ff-3a3e-4fbe-a572-983000b0d334') is distinct from '["강원도","제주도"]'::jsonb
 then raise exception 'explicit_candidates_mismatch'; end if;
end $$;

-- Optional in-transaction output; SQL Editor may hide it after COMMIT.
-- The runbook includes a persistent-table-only query to reconstruct this mapping.
-- Includes generated candidate IDs and all original source → destination IDs.
select r.*,d.candidate_list_id as final_list_id,
 (select jsonb_agg(jsonb_build_object('id',i.id,'title',i.title) order by i.sort_order,i.id)
  from public.project_list_items i where i.list_id=d.candidate_list_id) as final_candidates
from cleanup_result r left join public.project_decisions d on d.id=r.target_id
order by r.source;
select 'CHOICE_CLEANUP_OK' as result,4 as choices,2 as independent_lists,13 as candidate_items,
 (select count(*) from cleanup_before where kind='tasks') as tasks,0 as new_tasks;
commit;
