const STORAGE_KEY = "minsu-manager-state-v1";
const STATUS_OPTIONS = ["空房", "已入住", "待退房", "清扫中"];
const TOTAL_ROOMS = 7;

const ROOM_DEFINITIONS = [
  { id: "101", type: "大床房" },
  { id: "102", type: "大床房" },
  { id: "201", type: "双人间" },
  { id: "202", type: "双人间" },
  { id: "203", type: "双人间" },
  { id: "204", type: "双人间" },
  { id: "205", type: "双人间" },
];

const elements = {
  statsGrid: document.getElementById("statsGrid"),
  roomGrid: document.getElementById("roomGrid"),
  dashboardBody: document.getElementById("dashboardBody"),
  monthlyStatsGrid: document.getElementById("monthlyStatsGrid"),
  monthlyDashboardBody: document.getElementById("monthlyDashboardBody"),
  monthPicker: document.getElementById("monthPicker"),
  monthMeta: document.getElementById("monthMeta"),
  roomCardTemplate: document.getElementById("roomCardTemplate"),
  editorTitle: document.getElementById("editorTitle"),
  editorSubtitle: document.getElementById("editorSubtitle"),
  editorStatusBadge: document.getElementById("editorStatusBadge"),
  statusSwitch: document.getElementById("statusSwitch"),
  roomForm: document.getElementById("roomForm"),
  guestName: document.getElementById("guestName"),
  checkInAt: document.getElementById("checkInAt"),
  checkOutAt: document.getElementById("checkOutAt"),
  stayNights: document.getElementById("stayNights"),
  mealPlan: document.getElementById("mealPlan"),
  dietaryNotes: document.getElementById("dietaryNotes"),
  voiceTranscript: document.getElementById("voiceTranscript"),
  recordButton: document.getElementById("recordButton"),
  parseButton: document.getElementById("parseButton"),
  clearTranscriptButton: document.getElementById("clearTranscriptButton"),
  saveButton: document.getElementById("saveButton"),
  vacateButton: document.getElementById("vacateButton"),
  exportButton: document.getElementById("exportButton"),
  importInput: document.getElementById("importInput"),
  resetButton: document.getElementById("resetButton"),
  lastSavedAt: document.getElementById("lastSavedAt"),
  voiceHintText: document.getElementById("voiceHintText"),
};

let appState = loadState();
let rooms = appState.rooms;
let bookings = appState.bookings;
let selectedMonth = appState.selectedMonth;
let selectedRoomId = rooms[0]?.id ?? null;
let activeStatus = rooms[0]?.status ?? "空房";
let recognition = null;
let isRecording = false;

bootstrap();

function bootstrap() {
  setupSpeechRecognition();
  bindEvents();
  render();
}

function bindEvents() {
  elements.roomForm.addEventListener("submit", handleSaveRoom);
  elements.parseButton.addEventListener("click", handleParseTranscript);
  elements.clearTranscriptButton.addEventListener("click", () => {
    elements.voiceTranscript.value = "";
  });
  elements.recordButton.addEventListener("click", toggleRecording);
  elements.vacateButton.addEventListener("click", handleVacateRoom);
  elements.exportButton.addEventListener("click", exportData);
  elements.importInput.addEventListener("change", importData);
  elements.resetButton.addEventListener("click", resetData);
  elements.checkInAt.addEventListener("change", maybeAutofillStayNights);
  elements.checkOutAt.addEventListener("change", maybeAutofillStayNights);
  elements.stayNights.addEventListener("blur", normalizeStayNightsInput);
  elements.monthPicker.addEventListener("change", handleMonthChange);
}

function createRoom(id, type) {
  return {
    id,
    type,
    status: "空房",
    guestName: "",
    checkInAt: "",
    checkOutAt: "",
    stayNights: "",
    mealPlan: "待确认",
    dietaryNotes: "",
    lastUpdatedAt: "",
    activeBookingId: "",
  };
}

function createDefaultRooms() {
  return ROOM_DEFINITIONS.map((room) => createRoom(room.id, room.type));
}

function createInitialState() {
  return {
    version: 2,
    rooms: createDefaultRooms(),
    bookings: [],
    selectedMonth: getCurrentMonthValue(),
  };
}

function loadState() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return createInitialState();

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return migrateLegacyRooms(parsed);
    }
    return normalizeState(parsed);
  } catch (error) {
    console.error("读取本地房态失败：", error);
    return createInitialState();
  }
}

function normalizeState(candidate) {
  const state = {
    version: 2,
    rooms: normalizeRooms(candidate?.rooms),
    bookings: normalizeBookings(candidate?.bookings),
    selectedMonth: normalizeMonthValue(candidate?.selectedMonth),
  };

  repairState(state);
  return state;
}

function normalizeRooms(candidateRooms) {
  if (!Array.isArray(candidateRooms) || candidateRooms.length !== TOTAL_ROOMS) {
    return createDefaultRooms();
  }

  return ROOM_DEFINITIONS.map((definition, index) => ({
    ...createRoom(definition.id, definition.type),
    ...candidateRooms[index],
    id: definition.id,
    type: definition.type,
    stayNights: sanitizeStayNights(candidateRooms[index]?.stayNights),
  }));
}

function normalizeBookings(candidateBookings) {
  if (!Array.isArray(candidateBookings)) return [];

  return candidateBookings
    .map((booking) => ({
      id: booking?.id || generateId("booking"),
      roomId: booking?.roomId || "",
      roomType: booking?.roomType || "",
      guestName: booking?.guestName || "",
      checkInAt: booking?.checkInAt || "",
      checkOutAt: booking?.checkOutAt || "",
      stayNights: sanitizeStayNights(booking?.stayNights),
      mealPlan: booking?.mealPlan || "待确认",
      dietaryNotes: booking?.dietaryNotes || "",
      status: booking?.status || "已入住",
      updatedAt: booking?.updatedAt || "",
    }))
    .filter((booking) => booking.roomId || booking.guestName || booking.checkInAt || booking.checkOutAt);
}

function repairState(state) {
  state.rooms.forEach((room) => {
    const hasActiveSnapshot = hasStayData(room);
    const activeBooking = state.bookings.find((booking) => booking.id === room.activeBookingId);

    if (hasActiveSnapshot && !activeBooking) {
      const timestamp = room.lastUpdatedAt || new Date().toISOString();
      room.activeBookingId = room.activeBookingId || generateId("booking");
      upsertBookingFromRoom(room, state.bookings, timestamp);
    }

    if (!hasActiveSnapshot && room.status === "空房") {
      room.activeBookingId = "";
    }
  });
}

function migrateLegacyRooms(legacyRooms) {
  const roomsFromLegacy = ROOM_DEFINITIONS.map((definition, index) => ({
    ...createRoom(definition.id, definition.type),
    ...legacyRooms[index],
    id: definition.id,
    type: definition.type,
    stayNights: sanitizeStayNights(legacyRooms[index]?.stayNights),
    activeBookingId: legacyRooms[index]?.activeBookingId || "",
  }));

  const migrated = {
    version: 2,
    rooms: roomsFromLegacy,
    bookings: [],
    selectedMonth: getCurrentMonthValue(),
  };

  repairState(migrated);
  return migrated;
}

function saveState() {
  appState = {
    version: 2,
    rooms,
    bookings,
    selectedMonth,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  elements.lastSavedAt.textContent = `已保存：${formatDateTime(new Date().toISOString())}`;
}

function render() {
  renderStats();
  renderRoomGrid();
  renderEditor();
  renderDashboardTable();
  renderMonthlyDashboard();
}

function renderStats() {
  const occupied = rooms.filter((room) => ["已入住", "待退房"].includes(room.status)).length;
  const vacant = rooms.filter((room) => room.status === "空房").length;
  const dining = rooms.filter((room) => room.mealPlan === "用餐" && room.status !== "空房").length;
  const todayCheckout = rooms.filter((room) => isSameDay(room.checkOutAt, new Date())).length;

  const stats = [
    { label: "已入住 / 待退房", value: `${occupied} / ${TOTAL_ROOMS}`, footnote: "当前占用中的房间数量" },
    { label: "空房", value: String(vacant), footnote: "可立即安排入住的房间" },
    { label: "用餐客人", value: String(dining), footnote: "已标记需要用餐的房间" },
    { label: "今日退房", value: String(todayCheckout), footnote: "退房日期落在今天的房间" },
  ];

  elements.statsGrid.innerHTML = stats
    .map(
      (stat) => `
        <article class="stat-card">
          <p class="stat-label">${stat.label}</p>
          <p class="stat-value">${stat.value}</p>
          <p class="stat-footnote">${stat.footnote}</p>
        </article>
      `
    )
    .join("");
}

function renderRoomGrid() {
  elements.roomGrid.innerHTML = "";

  rooms.forEach((room) => {
    const fragment = elements.roomCardTemplate.content.cloneNode(true);
    const button = fragment.querySelector(".room-card");
    const name = fragment.querySelector(".room-name");
    const type = fragment.querySelector(".room-type");
    const statusChip = fragment.querySelector(".room-status-chip");
    const guest = fragment.querySelector(".room-guest");
    const checkin = fragment.querySelector(".room-checkin");
    const checkout = fragment.querySelector(".room-checkout");
    const meal = fragment.querySelector(".room-meal");
    const diet = fragment.querySelector(".room-diet");

    name.textContent = room.id;
    type.textContent = room.type;
    guest.textContent = room.guestName || "暂无入住";
    checkin.textContent = formatDateTime(room.checkInAt);
    checkout.textContent = formatDateTime(room.checkOutAt);
    meal.textContent = room.mealPlan || "待确认";
    diet.textContent = room.dietaryNotes || "无忌口备注";

    if (!room.guestName) guest.classList.add("empty-value");
    if (!room.dietaryNotes) diet.classList.add("empty-value");

    statusChip.textContent = room.status;
    applyStatusClass(statusChip, room.status);

    if (room.id === selectedRoomId) {
      button.classList.add("selected");
    }

    button.addEventListener("click", () => {
      selectedRoomId = room.id;
      activeStatus = room.status;
      render();
    });

    elements.roomGrid.appendChild(fragment);
  });
}

function renderEditor() {
  const room = getSelectedRoom();
  if (!room) return;

  elements.editorTitle.textContent = `${room.id} · ${room.type}`;
  elements.editorSubtitle.textContent = room.lastUpdatedAt
    ? `最后更新：${formatDateTime(room.lastUpdatedAt)}`
    : "支持手动录入，也支持点击语音按钮说一句话完成更新。";
  elements.editorStatusBadge.textContent = room.status;
  elements.editorStatusBadge.className = "status-badge";
  applyStatusClass(elements.editorStatusBadge, room.status);

  elements.guestName.value = room.guestName;
  elements.checkInAt.value = toInputDateTime(room.checkInAt);
  elements.checkOutAt.value = toInputDateTime(room.checkOutAt);
  elements.stayNights.value = room.stayNights;
  elements.mealPlan.value = room.mealPlan;
  elements.dietaryNotes.value = room.dietaryNotes;
  elements.voiceHintText.textContent = `当前是 ${room.id}。建议说：“入住王敏，今天下午三点入住，后天中午十二点退房，住两晚，用餐，不吃香菜。”`;

  renderStatusSwitch(room.status);
}

function renderStatusSwitch(currentStatus) {
  elements.statusSwitch.innerHTML = "";

  STATUS_OPTIONS.forEach((status) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status-option";
    button.textContent = status;

    if (status === currentStatus) {
      button.classList.add("active");
      activeStatus = status;
    }

    button.addEventListener("click", () => {
      activeStatus = status;
      renderStatusSwitch(status);
      elements.editorStatusBadge.textContent = status;
      elements.editorStatusBadge.className = "status-badge";
      applyStatusClass(elements.editorStatusBadge, status);
    });

    elements.statusSwitch.appendChild(button);
  });
}

function renderDashboardTable() {
  elements.dashboardBody.innerHTML = rooms
    .map(
      (room) => `
        <tr>
          <td><strong>${room.id}</strong></td>
          <td>${room.type}</td>
          <td><span class="table-status ${statusClassName(room.status)}">${room.status}</span></td>
          <td>${room.guestName || "-"}</td>
          <td>${formatDateTime(room.checkInAt)}</td>
          <td>${formatDateTime(room.checkOutAt)}</td>
          <td>${formatStayNights(room.stayNights)}</td>
          <td>${room.mealPlan || "待确认"}</td>
          <td>${room.dietaryNotes || "-"}</td>
        </tr>
      `
    )
    .join("");
}

function renderMonthlyDashboard() {
  selectedMonth = normalizeMonthValue(selectedMonth);
  elements.monthPicker.value = selectedMonth;

  const monthRecords = getMonthlyBookings(selectedMonth);
  const monthRange = getMonthRange(selectedMonth);
  const monthlyRoomNights = monthRecords.reduce(
    (total, booking) => total + getBookingOverlapNights(booking, monthRange),
    0
  );
  const averageStay = monthRecords.length
    ? monthRecords.reduce((total, booking) => total + resolveStayNights(booking), 0) / monthRecords.length
    : 0;
  const monthCheckouts = monthRecords.filter((booking) => isWithinMonth(booking.checkOutAt, monthRange)).length;
  const monthDining = monthRecords.filter((booking) => booking.mealPlan === "用餐").length;
  const monthDietary = monthRecords.filter((booking) => booking.dietaryNotes).length;
  const occupancyRate = monthRange.daysInMonth
    ? monthlyRoomNights / (TOTAL_ROOMS * monthRange.daysInMonth)
    : 0;

  const monthlyStats = [
    {
      label: "本月入住单",
      value: String(monthRecords.length),
      footnote: "入住时间、退房时间或停留区间落在本月的记录",
    },
    {
      label: "本月房晚",
      value: `${monthlyRoomNights} 晚`,
      footnote: "跨月入住会按本月实际占用的房晚计算",
    },
    {
      label: "平均入住时长",
      value: monthRecords.length ? `${averageStay.toFixed(1)} 晚` : "0 晚",
      footnote: "按每一笔入住记录的总停留时长计算",
    },
    {
      label: "平均入住率",
      value: `${Math.round(occupancyRate * 100)}%`,
      footnote: `${TOTAL_ROOMS} 间房的月度房晚利用率`,
    },
    {
      label: "本月用餐单",
      value: String(monthDining),
      footnote: "已标记“用餐”的入住记录",
    },
    {
      label: "本月退房单",
      value: String(monthCheckouts),
      footnote: `含 ${monthDietary} 条有忌口或备注的记录`,
    },
  ];

  elements.monthMeta.textContent = `${formatMonthLabel(selectedMonth)} · 累计 ${bookings.length} 条入住记录`;
  elements.monthlyStatsGrid.innerHTML = monthlyStats
    .map(
      (stat) => `
        <article class="compact-stat-card">
          <p class="compact-stat-label">${stat.label}</p>
          <p class="compact-stat-value">${stat.value}</p>
          <p class="compact-stat-footnote">${stat.footnote}</p>
        </article>
      `
    )
    .join("");

  if (!monthRecords.length) {
    elements.monthlyDashboardBody.innerHTML = `
      <tr class="empty-table-row">
        <td colspan="9">这个月份还没有入住记录。后续每次保存房态，系统都会自动沉淀到月度大盘。</td>
      </tr>
    `;
    return;
  }

  elements.monthlyDashboardBody.innerHTML = monthRecords
    .sort(sortBookingsForTable)
    .map((booking) => {
      const overlapNights = getBookingOverlapNights(booking, monthRange);
      return `
        <tr>
          <td><strong>${booking.roomId || "-"}</strong></td>
          <td>${booking.roomType || "-"}</td>
          <td>${booking.guestName || "-"}</td>
          <td>${formatDateTime(booking.checkInAt)}</td>
          <td>${formatDateTime(booking.checkOutAt)}</td>
          <td>${overlapNights ? `${overlapNights} 晚` : "-"}</td>
          <td>${formatStayNights(resolveStayNights(booking))}</td>
          <td>${booking.mealPlan || "待确认"}</td>
          <td>${booking.dietaryNotes || "-"}</td>
        </tr>
      `;
    })
    .join("");
}

function handleSaveRoom(event) {
  event.preventDefault();
  const room = getSelectedRoom();
  if (!room) return;

  const now = new Date().toISOString();
  const draftRoom = {
    ...room,
    status: activeStatus,
    guestName: elements.guestName.value.trim(),
    checkInAt: fromInputDateTime(elements.checkInAt.value),
    checkOutAt: fromInputDateTime(elements.checkOutAt.value),
    stayNights: sanitizeStayNights(elements.stayNights.value),
    mealPlan: elements.mealPlan.value,
    dietaryNotes: elements.dietaryNotes.value.trim(),
    lastUpdatedAt: now,
  };

  if (!draftRoom.stayNights && draftRoom.checkInAt && draftRoom.checkOutAt) {
    draftRoom.stayNights = String(calculateStayNights(draftRoom.checkInAt, draftRoom.checkOutAt));
  }

  if (draftRoom.status === "空房") {
    if (hasStayData(draftRoom)) {
      upsertBookingFromRoom(draftRoom, bookings, now);
    }
    Object.assign(room, createRoom(room.id, room.type), {
      lastUpdatedAt: now,
    });
    activeStatus = room.status;
  } else {
    upsertBookingFromRoom(draftRoom, bookings, now);
    Object.assign(room, draftRoom);
  }

  saveState();
  render();
}

function handleVacateRoom() {
  const room = getSelectedRoom();
  if (!room) return;

  Object.assign(room, createRoom(room.id, room.type), {
    lastUpdatedAt: new Date().toISOString(),
  });
  activeStatus = room.status;
  elements.voiceTranscript.value = "";
  saveState();
  render();
}

function handleParseTranscript() {
  const room = getSelectedRoom();
  const transcript = elements.voiceTranscript.value.trim();
  if (!room || !transcript) return;

  const updates = parseTranscript(transcript);

  if (updates.status) {
    activeStatus = updates.status;
    renderStatusSwitch(updates.status);
  }
  if (updates.guestName) {
    elements.guestName.value = updates.guestName;
  }
  if (updates.checkInAt) {
    elements.checkInAt.value = toInputDateTime(updates.checkInAt);
  }
  if (updates.checkOutAt) {
    elements.checkOutAt.value = toInputDateTime(updates.checkOutAt);
  }
  if (updates.stayNights !== undefined && updates.stayNights !== "") {
    elements.stayNights.value = updates.stayNights;
  } else {
    maybeAutofillStayNights();
  }
  if (updates.mealPlan) {
    elements.mealPlan.value = updates.mealPlan;
  }
  if (updates.dietaryNotes) {
    elements.dietaryNotes.value = updates.dietaryNotes;
  }
}

function handleMonthChange(event) {
  selectedMonth = normalizeMonthValue(event.target.value);
  saveState();
  renderMonthlyDashboard();
}

function parseTranscript(text) {
  const normalized = text
    .replace(/[。！!]/g, "，")
    .replace(/\s+/g, "")
    .replace(/俩晚/g, "两晚");
  const clauses = normalized.split(/[，,；;]/).filter(Boolean);
  const updates = {};

  if (/空房|已退房|退房完成|清空/.test(normalized)) updates.status = "空房";
  else if (/待退房|准备退房|今天退房/.test(normalized)) updates.status = "待退房";
  else if (/清扫|打扫|保洁/.test(normalized)) updates.status = "清扫中";
  else if (/入住|在住|续住/.test(normalized)) updates.status = "已入住";

  const stayMatch = normalized.match(/住([零一二两三四五六七八九十\d]+)(晚|天)/);
  if (stayMatch) {
    updates.stayNights = String(parseChineseNumber(stayMatch[1]));
  }

  if (/不吃早餐|不用餐|不吃饭|不含餐/.test(normalized)) updates.mealPlan = "不吃";
  else if (/用餐|含早餐|吃早餐|吃饭/.test(normalized)) updates.mealPlan = "用餐";
  else if (/待确认/.test(normalized)) updates.mealPlan = "待确认";

  const dietPatterns = [
    /不吃([\u4e00-\u9fa5A-Za-z0-9、，,]{1,20})/,
    /忌口([\u4e00-\u9fa5A-Za-z0-9、，,]{1,20})/,
    /不能吃([\u4e00-\u9fa5A-Za-z0-9、，,]{1,20})/,
    /过敏([\u4e00-\u9fa5A-Za-z0-9、，,]{1,20})/,
  ];

  for (const pattern of dietPatterns) {
    const match = normalized.match(pattern);
    if (match) {
      const prefix = pattern.source.startsWith("过敏") ? "过敏：" : "";
      const rawValue = match[1] ? match[1].replace(/(入住|退房|住\d+[晚天]|用餐|吃早餐).*$/, "") : "";
      updates.dietaryNotes = prefix + rawValue.replace(/，/g, "、");
      break;
    }
  }

  const namePatterns = [
    /入住([\u4e00-\u9fa5A-Za-z·]{2,12})/,
    /客人(?:是|叫)?([\u4e00-\u9fa5A-Za-z·]{2,12})/,
    /房客(?:是|叫)?([\u4e00-\u9fa5A-Za-z·]{2,12})/,
  ];
  for (const pattern of namePatterns) {
    const match = normalized.match(pattern);
    if (match) {
      updates.guestName = match[1];
      break;
    }
  }

  const checkInClause = clauses.find((clause) => clause.includes("入住")) || normalized;
  const checkOutClause = clauses.find((clause) => clause.includes("退房")) || normalized;
  const parsedCheckIn = extractDateTime(checkInClause);
  const parsedCheckOut = extractDateTime(checkOutClause);

  if (parsedCheckIn && checkInClause.includes("入住")) updates.checkInAt = parsedCheckIn;
  if (parsedCheckOut && checkOutClause.includes("退房")) updates.checkOutAt = parsedCheckOut;

  return updates;
}

function extractDateTime(text) {
  if (!text) return "";

  const now = new Date();
  let targetDate = new Date(now);
  let matchedDate = false;

  const relativeMap = { 今天: 0, 明天: 1, 后天: 2, 大后天: 3 };
  const relativeKey = Object.keys(relativeMap).find((key) => text.includes(key));
  if (relativeKey) {
    targetDate.setDate(now.getDate() + relativeMap[relativeKey]);
    matchedDate = true;
  }

  const fullDateMatch = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  const monthDateMatch = text.match(/(\d{1,2})月(\d{1,2})日/);

  if (fullDateMatch) {
    targetDate = new Date(
      Number(fullDateMatch[1]),
      Number(fullDateMatch[2]) - 1,
      Number(fullDateMatch[3]),
      targetDate.getHours(),
      targetDate.getMinutes()
    );
    matchedDate = true;
  } else if (monthDateMatch) {
    targetDate = new Date(
      now.getFullYear(),
      Number(monthDateMatch[1]) - 1,
      Number(monthDateMatch[2]),
      targetDate.getHours(),
      targetDate.getMinutes()
    );
    matchedDate = true;
  }

  const timeMatch = text.match(/(凌晨|早上|上午|中午|下午|晚上)?(\d{1,2})点(?:(\d{1,2})分|半)?/);
  if (timeMatch) {
    let hour = Number(timeMatch[2]);
    const minute = timeMatch[3] ? Number(timeMatch[3]) : timeMatch[0].includes("半") ? 30 : 0;
    const period = timeMatch[1] || "";

    if ((period === "下午" || period === "晚上") && hour < 12) hour += 12;
    if (period === "中午" && hour < 11) hour += 12;
    if (period === "凌晨" && hour === 12) hour = 0;

    targetDate.setHours(hour, minute, 0, 0);
  } else {
    targetDate.setHours(12, 0, 0, 0);
  }

  return matchedDate || timeMatch ? targetDate.toISOString() : "";
}

function maybeAutofillStayNights() {
  const checkIn = fromInputDateTime(elements.checkInAt.value);
  const checkOut = fromInputDateTime(elements.checkOutAt.value);
  if (!checkIn || !checkOut) return;

  const nights = calculateStayNights(checkIn, checkOut);
  if (nights >= 0) {
    elements.stayNights.value = String(nights);
  }
}

function calculateStayNights(checkInAt, checkOutAt) {
  const start = new Date(checkInAt);
  const end = new Date(checkOutAt);
  const diffMs = end - start;
  return Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

function normalizeStayNightsInput() {
  elements.stayNights.value = sanitizeStayNights(elements.stayNights.value);
}

function sanitizeStayNights(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  return String(Math.max(0, Number.parseInt(trimmed, 10) || 0));
}

function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`;
}

function formatStayNights(value) {
  const normalized = sanitizeStayNights(value);
  return normalized ? `${normalized} 晚` : "-";
}

function toInputDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`;
}

function fromInputDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function statusClassName(status) {
  if (status === "空房") return "status-vacant";
  if (status === "已入住") return "status-occupied";
  if (status === "待退房") return "status-ready";
  return "status-cleaning";
}

function applyStatusClass(element, status) {
  element.classList.add(statusClassName(status));
}

function getSelectedRoom() {
  return rooms.find((room) => room.id === selectedRoomId);
}

function hasStayData(record) {
  return Boolean(record?.guestName || record?.checkInAt || record?.checkOutAt || sanitizeStayNights(record?.stayNights));
}

function upsertBookingFromRoom(roomSnapshot, targetBookings, timestamp) {
  if (!hasStayData(roomSnapshot)) return;

  const bookingId = roomSnapshot.activeBookingId || generateId("booking");
  roomSnapshot.activeBookingId = bookingId;

  const booking = {
    id: bookingId,
    roomId: roomSnapshot.id,
    roomType: roomSnapshot.type,
    guestName: roomSnapshot.guestName,
    checkInAt: roomSnapshot.checkInAt,
    checkOutAt: roomSnapshot.checkOutAt,
    stayNights: sanitizeStayNights(roomSnapshot.stayNights) || String(resolveStayNights(roomSnapshot)),
    mealPlan: roomSnapshot.mealPlan,
    dietaryNotes: roomSnapshot.dietaryNotes,
    status: roomSnapshot.status,
    updatedAt: timestamp,
  };

  const existingIndex = targetBookings.findIndex((item) => item.id === bookingId);
  if (existingIndex >= 0) {
    targetBookings.splice(existingIndex, 1, booking);
  } else {
    targetBookings.unshift(booking);
  }
}

function resolveStayNights(record) {
  const explicit = sanitizeStayNights(record?.stayNights);
  if (explicit) return Number(explicit);
  if (record?.checkInAt && record?.checkOutAt) {
    return calculateStayNights(record.checkInAt, record.checkOutAt);
  }
  return 0;
}

function getCurrentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

function normalizeMonthValue(value) {
  return /^\d{4}-\d{2}$/.test(String(value || "")) ? String(value) : getCurrentMonthValue();
}

function getMonthRange(monthValue) {
  const normalized = normalizeMonthValue(monthValue);
  const [yearText, monthText] = normalized.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;

  return {
    start: new Date(year, monthIndex, 1, 0, 0, 0, 0),
    endExclusive: new Date(year, monthIndex + 1, 1, 0, 0, 0, 0),
    daysInMonth: new Date(year, monthIndex + 1, 0).getDate(),
  };
}

function formatMonthLabel(monthValue) {
  const normalized = normalizeMonthValue(monthValue);
  const [yearText, monthText] = normalized.split("-");
  return `${yearText} 年 ${monthText} 月`;
}

function getMonthlyBookings(monthValue) {
  const monthRange = getMonthRange(monthValue);
  return bookings.filter((booking) => bookingTouchesMonth(booking, monthRange));
}

function bookingTouchesMonth(booking, monthRange) {
  const checkIn = booking.checkInAt ? new Date(booking.checkInAt) : null;
  const checkOut = booking.checkOutAt ? new Date(booking.checkOutAt) : null;
  const start = monthRange.start;
  const end = monthRange.endExclusive;

  if (checkIn && checkOut) {
    return checkIn < end && checkOut >= start;
  }
  if (checkIn) {
    return checkIn >= start && checkIn < end;
  }
  if (checkOut) {
    return checkOut >= start && checkOut < end;
  }
  return false;
}

function getBookingOverlapNights(booking, monthRange) {
  if (!booking.checkInAt || !booking.checkOutAt) return 0;

  const overlapStart = new Date(Math.max(new Date(booking.checkInAt).getTime(), monthRange.start.getTime()));
  const overlapEnd = new Date(
    Math.min(new Date(booking.checkOutAt).getTime(), monthRange.endExclusive.getTime())
  );

  if (overlapEnd <= overlapStart) return 0;
  return calculateStayNights(overlapStart.toISOString(), overlapEnd.toISOString());
}

function isWithinMonth(isoValue, monthRange) {
  if (!isoValue) return false;
  const date = new Date(isoValue);
  return date >= monthRange.start && date < monthRange.endExclusive;
}

function sortBookingsForTable(left, right) {
  const leftTime = new Date(left.checkInAt || left.updatedAt || 0).getTime();
  const rightTime = new Date(right.checkInAt || right.updatedAt || 0).getTime();
  return leftTime - rightTime;
}

function parseChineseNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);

  const map = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (value === "十") return 10;
  if (value.startsWith("十")) return 10 + (map[value[1]] || 0);
  if (value.endsWith("十")) return (map[value[0]] || 0) * 10;
  if (value.includes("十")) {
    const [left, right] = value.split("十");
    return (map[left] || 0) * 10 + (map[right] || 0);
  }
  return map[value] || 0;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function isSameDay(isoValue, targetDate) {
  if (!isoValue) return false;
  const date = new Date(isoValue);
  return (
    date.getFullYear() === targetDate.getFullYear() &&
    date.getMonth() === targetDate.getMonth() &&
    date.getDate() === targetDate.getDate()
  );
}

function exportData() {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    selectedMonth,
    rooms,
    bookings,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `minsu-manager-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function importData(event) {
  const [file] = event.target.files;
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const nextState = Array.isArray(parsed) ? migrateLegacyRooms(parsed) : normalizeState(parsed);

      rooms = nextState.rooms;
      bookings = nextState.bookings;
      selectedMonth = nextState.selectedMonth;
      selectedRoomId = rooms[0]?.id ?? null;
      activeStatus = rooms[0]?.status ?? "空房";
      elements.voiceTranscript.value = "";

      saveState();
      render();
    } catch (error) {
      alert("导入失败：请使用系统导出的 JSON 文件。");
      console.error(error);
    } finally {
      elements.importInput.value = "";
    }
  };
  reader.readAsText(file);
}

function resetData() {
  const confirmed = window.confirm("确定恢复为初始房态吗？当前本地数据和入住记录会被清空。");
  if (!confirmed) return;

  const initialState = createInitialState();
  rooms = initialState.rooms;
  bookings = initialState.bookings;
  selectedMonth = initialState.selectedMonth;
  selectedRoomId = rooms[0].id;
  activeStatus = rooms[0].status;
  elements.voiceTranscript.value = "";

  saveState();
  render();
}

function setupSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    elements.recordButton.disabled = true;
    elements.recordButton.textContent = "当前浏览器不支持语音";
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = "zh-CN";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    isRecording = true;
    elements.recordButton.textContent = "录音中，点击停止";
  };

  recognition.onend = () => {
    isRecording = false;
    elements.recordButton.textContent = "开始语音";
  };

  recognition.onerror = (event) => {
    console.error("语音识别失败：", event.error);
    elements.recordButton.textContent = "开始语音";
    isRecording = false;
  };

  recognition.onresult = (event) => {
    const transcript = Array.from(event.results)
      .map((result) => result[0]?.transcript || "")
      .join("");
    elements.voiceTranscript.value = transcript;
    handleParseTranscript();
  };
}

function toggleRecording() {
  if (!recognition) return;
  if (isRecording) {
    recognition.stop();
    return;
  }
  recognition.start();
}

function generateId(prefix) {
  if (window.crypto?.randomUUID) {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
