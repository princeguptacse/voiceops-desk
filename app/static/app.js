(() => {
  const PRESET_CALLS = {
    checkout: {
      caller: "Neha S. (Merchant Ops)",
      transcript:
        "Alert! Our Checkout API in ap-south is throwing 502 and 504 errors for 45% of UPI payments. Over 850 customers are stuck on the payment screen with 15 second timeouts.",
    },
    sso: {
      caller: "Liam W. (IT Admin)",
      transcript:
        "Hi support, we are seeing an intermittent SSO login loop on Auth Gateway since the morning deploy. Around 40 accounts in Europe are getting 401 unauthorized errors.",
    },
    billing: {
      caller: "Rohan V. (Finance)",
      transcript:
        "Quick question on Billing Engine: our monthly PDF invoice export is taking around 6 minutes to generate today, can you check if the export queue is backed up?",
    },
  };

  const state = {
    tickets: [],
    selectedId: null,
    filter: "ALL",
    search: "",
    ttsEnabled: true,
    recording: false,
    recognition: null,
    simTimer: null,
    providers: null,
  };

  const els = {
    aiPill: document.getElementById("ai-pill"),
    navOpenBadge: document.getElementById("nav-open-badge"),
    viewHeading: document.getElementById("view-heading"),
    viewDesk: document.getElementById("view-desk"),
    viewAnalytics: document.getElementById("view-analytics"),
    ttsToggleBtn: document.getElementById("tts-toggle-btn"),
    ttsLabel: document.getElementById("tts-label"),
    voiceOrb: document.getElementById("voice-orb"),
    voiceEq: document.getElementById("voice-eq"),
    callStatusText: document.getElementById("call-status-text"),
    micBtn: document.getElementById("mic-btn"),
    micBtnLabel: document.getElementById("mic-btn-label"),
    micHint: document.getElementById("mic-hint"),
    callerInput: document.getElementById("caller-input"),
    transcriptInput: document.getElementById("transcript-input"),
    intakeForm: document.getElementById("intake-form"),
    clearTranscriptBtn: document.getElementById("clear-transcript-btn"),
    commandForm: document.getElementById("command-form"),
    commandInput: document.getElementById("command-input"),
    commandFeedback: document.getElementById("command-feedback"),
    cmdMicBtn: document.getElementById("cmd-mic-btn"),
    searchInput: document.getElementById("search-input"),
    ticketList: document.getElementById("ticket-list"),
    detailEmpty: document.getElementById("detail-empty"),
    detailContent: document.getElementById("detail-content"),
    detailId: document.getElementById("detail-id"),
    detailSevBadge: document.getElementById("detail-sev-badge"),
    detailSla: document.getElementById("detail-sla"),
    detailCountdown: document.getElementById("detail-countdown"),
    detailTitle: document.getElementById("detail-title"),
    detailCaller: document.getElementById("detail-caller"),
    detailStatusSelect: document.getElementById("detail-status-select"),
    detailSeveritySelect: document.getElementById("detail-severity-select"),
    detailTeamSelect: document.getElementById("detail-team-select"),
    detailCategory: document.getElementById("detail-category"),
    detailService: document.getElementById("detail-service"),
    detailSignals: document.getElementById("detail-signals"),
    detailSummary: document.getElementById("detail-summary"),
    detailTranscript: document.getElementById("detail-transcript"),
    detailRunbook: document.getElementById("detail-runbook"),
    runbookProgress: document.getElementById("runbook-progress"),
    runbookBar: document.getElementById("runbook-bar"),
    aiEnhanceBtn: document.getElementById("ai-enhance-btn"),
    aiKeyBanner: document.getElementById("ai-key-banner"),
    aiAnalysisBox: document.getElementById("ai-analysis-box"),
    detailEvents: document.getElementById("detail-events"),
    speakBriefBtn: document.getElementById("speak-brief-btn"),
    exportReportLink: document.getElementById("export-report-link"),
    webhookPreviewBtn: document.getElementById("webhook-preview-btn"),
    webhookModal: document.getElementById("webhook-modal"),
    webhookJsonBox: document.getElementById("webhook-json-box"),
    closeWebhookBtn: document.getElementById("close-webhook-btn"),
    copyEscalationBtn: document.getElementById("copy-escalation-btn"),
    openProvidersBtn: document.getElementById("open-providers-btn"),
    providersModal: document.getElementById("providers-modal"),
    providersTable: document.getElementById("providers-table"),
    closeProvidersBtn: document.getElementById("close-providers-btn"),
    statTotal: document.getElementById("stat-total"),
    statOpen: document.getElementById("stat-open"),
    statP1: document.getElementById("stat-p1"),
    statResolved: document.getElementById("stat-resolved"),
    sevStackedBar: document.getElementById("sev-stacked-bar"),
    sevLegend: document.getElementById("sev-legend"),
    teamBars: document.getElementById("team-bars"),
    globalActivityList: document.getElementById("global-activity-list"),
    toast: document.getElementById("toast"),
  };

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.add("hidden"), 2500);
  }

  function setEqMode(mode) {
    els.voiceEq.className = mode ? `eq-bars ${mode}` : "eq-bars";
  }

  function speak(text, { pitch = 1.0, rate = 1.03, queue = false, onDone = null } = {}) {
    if (!state.ttsEnabled || !("speechSynthesis" in window) || !text) {
      if (onDone) onDone();
      return;
    }
    if (!queue) {
      window.speechSynthesis.cancel();
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = rate;
    utter.pitch = pitch;
    setEqMode("speaking");
    utter.onend = () => {
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        setEqMode(state.recording ? "recording" : "");
      }
      if (onDone) onDone();
    };
    utter.onerror = () => {
      setEqMode("");
      if (onDone) onDone();
    };
    window.speechSynthesis.speak(utter);
  }

  async function api(url, options = {}) {
    const resp = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function initSpeechRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      els.micBtn.disabled = true;
      els.micBtnLabel.textContent = "No Mic API";
      els.cmdMicBtn.disabled = true;
      els.micHint.textContent = "Use Chrome/Edge for live mic, or click any 2-Way Demo Call above.";
      els.micHint.classList.remove("hidden");
      return;
    }

    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";

    let finalBuffer = "";
    rec.onstart = () => {
      state.recording = true;
      finalBuffer = els.transcriptInput.value ? els.transcriptInput.value + " " : "";
      els.micBtnLabel.textContent = "Stop Mic";
      els.micBtn.classList.add("recording");
      els.voiceOrb.className = "voice-orb active";
      setEqMode("recording");
      els.callStatusText.textContent = "Listening to caller...";
    };

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalBuffer += piece + " ";
        else interim += piece;
      }
      els.transcriptInput.value = (finalBuffer + interim).trim();
    };

    rec.onerror = (event) => {
      showToast(`Mic notice: ${event.error}`);
      state.recording = false;
      els.micBtnLabel.textContent = "Start Mic";
      els.micBtn.classList.remove("recording");
      els.voiceOrb.className = "voice-orb";
      setEqMode("");
      els.callStatusText.textContent = "Ready for caller or simulation";
    };

    rec.onend = () => {
      state.recording = false;
      els.micBtnLabel.textContent = "Start Mic";
      els.micBtn.classList.remove("recording");
      els.voiceOrb.className = "voice-orb";
      setEqMode("");
      els.callStatusText.textContent = "Ready for caller or simulation";
    };

    state.recognition = rec;
  }

  function listenSingleCommand() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("Voice commands require Chrome/Edge mic API.");
      return;
    }
    const cmdRec = new SpeechRec();
    cmdRec.lang = "en-US";
    cmdRec.interimResults = false;
    els.cmdMicBtn.textContent = "Listening...";
    cmdRec.onresult = async (ev) => {
      const spoken = ev.results[0][0].transcript;
      els.commandInput.value = spoken;
      await runVoiceCommand(spoken);
    };
    cmdRec.onerror = () => showToast("Could not capture command — try typing or clicking a chip.");
    cmdRec.onend = () => {
      els.cmdMicBtn.textContent = "Speak Cmd";
    };
    cmdRec.start();
  }

  async function refreshHealth() {
    try {
      const health = await api("/api/health");
      const p = health.providers;
      state.providers = p;
      if (p.cloud_ai_ready) {
        els.aiPill.textContent = `Cloud Key: ${p.llm_provider}`;
        els.aiPill.className = "key-chip connected";
      } else {
        els.aiPill.textContent = "Cloud Key: key not set";
        els.aiPill.className = "key-chip";
      }
      renderProvidersTable();
    } catch {
      els.aiPill.textContent = "Server offline";
    }
  }

  function renderProvidersTable() {
    if (!state.providers) return;
    const p = state.providers;
    const rows = [
      ["Local Deterministic Triage", "Active (Zero-Key)", true],
      ["Browser Web Speech (STT + TTS)", "speechSynthesis" in window ? "Active (On-Device)" : "Partial", true],
      ["OpenAI (gpt-4o-mini)", p.openai_key, p.openai_key === "configured"],
      ["Google Gemini (gemini-2.5-flash)", p.gemini_key, p.gemini_key === "configured"],
      ["Deepgram Cloud STT", p.deepgram_key, p.deepgram_key === "configured"],
      ["ElevenLabs Cloud TTS", p.elevenlabs_key, p.elevenlabs_key === "configured"],
    ];
    els.providersTable.innerHTML = "";
    for (const [name, status, ok] of rows) {
      const div = document.createElement("div");
      div.className = "provider-row";
      div.innerHTML = `
        <strong>${name}</strong>
        <span class="sev-badge ${ok ? "sev-P3" : "sev-P2"}">${status}</span>
      `;
      els.providersTable.appendChild(div);
    }
  }

  function renderAnalytics(metrics) {
    if (!metrics) return;
    els.navOpenBadge.textContent = metrics.open;
    els.statTotal.textContent = metrics.total;
    els.statOpen.textContent = metrics.open;
    els.statP1.textContent = metrics.p1_critical;
    els.statResolved.textContent = metrics.resolved;

    // Severity breakdown bar
    const sevCounts = { P1: 0, P2: 0, P3: 0 };
    const teamCounts = {};
    const allEvents = [];
    for (const t of state.tickets) {
      sevCounts[t.severity] = (sevCounts[t.severity] || 0) + 1;
      teamCounts[t.team] = (teamCounts[t.team] || 0) + 1;
      for (const ev of t.events || []) {
        allEvents.push({ id: t.id, ...ev });
      }
    }
    const total = Math.max(1, state.tickets.length);
    els.sevStackedBar.innerHTML = `
      <div class="sev-seg-P1" style="width:${(sevCounts.P1 / total) * 100}%"></div>
      <div class="sev-seg-P2" style="width:${(sevCounts.P2 / total) * 100}%"></div>
      <div class="sev-seg-P3" style="width:${(sevCounts.P3 / total) * 100}%"></div>
    `;
    els.sevLegend.innerHTML = `
      <span><strong>${sevCounts.P1}</strong> P1 Critical</span>
      <span><strong>${sevCounts.P2}</strong> P2 High</span>
      <span><strong>${sevCounts.P3}</strong> P3 Normal</span>
    `;

    const maxTeam = Math.max(1, ...Object.values(teamCounts));
    els.teamBars.innerHTML = "";
    for (const [team, cnt] of Object.entries(teamCounts)) {
      const row = document.createElement("div");
      row.className = "team-bar-row";
      const pct = Math.round((cnt / maxTeam) * 100);
      row.innerHTML = `
        <span>${team}</span>
        <div class="team-bar-track"><div class="team-bar-fill" style="width:${pct}%"></div></div>
        <strong>${cnt}</strong>
      `;
      els.teamBars.appendChild(row);
    }

    allEvents.sort((a, b) => b.created_at.localeCompare(a.created_at));
    els.globalActivityList.innerHTML = "";
    for (const ev of allEvents.slice(0, 8)) {
      const li = document.createElement("li");
      li.innerHTML = `<span><strong>${ev.id}</strong> &middot; ${ev.actor}: ${ev.action}</span><span class="muted">${ev.created_at.replace("T", " ").replace("Z", "")}</span>`;
      els.globalActivityList.appendChild(li);
    }
  }

  function updateSlaCountdown() {
    const t = selectedTicket();
    if (!t || els.detailContent.classList.contains("hidden")) return;
    if (t.status === "Resolved") {
      els.detailCountdown.textContent = "SLA Met · Resolved";
      els.detailCountdown.className = "sla-live done";
      return;
    }
    const createdMs = Date.parse(t.created_at);
    const targetMs = createdMs + t.sla_minutes * 60 * 1000;
    const diffSec = Math.floor((targetMs - Date.now()) / 1000);
    if (diffSec <= 0) {
      els.detailCountdown.textContent = "SLA Overdue";
      els.detailCountdown.className = "sla-live breached";
      return;
    }
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    els.detailCountdown.textContent = `${mins}m ${String(secs).padStart(2, "0")}s left`;
    els.detailCountdown.className = mins < 5 ? "sla-live breached" : "sla-live";
  }

  function renderTicketList() {
    const q = state.search.trim().toLowerCase();
    const filtered = state.tickets.filter((t) => {
      if (state.filter === "Resolved" && t.status !== "Resolved") return false;
      if (state.filter === "OPEN" && t.status === "Resolved") return false;
      if (!q) return true;
      return [t.id, t.title, t.service, t.team, t.caller, t.transcript]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    els.ticketList.innerHTML = "";
    if (!filtered.length) {
      els.ticketList.innerHTML = '<div class="empty-stage" style="padding:24px">No matching incidents.</div>';
      return;
    }

    for (const t of filtered) {
      const card = document.createElement("div");
      card.className = `ticket-card${t.id === state.selectedId ? " active" : ""}`;
      card.innerHTML = `
        <div class="ticket-card-top">
          <div>
            <span class="ticket-id">${t.id}</span>
            <span class="sev-badge sev-${t.severity}">${t.severity}</span>
          </div>
          <span class="status-tag ${t.status}">${t.status}</span>
        </div>
        <div class="ticket-card-title"></div>
        <div class="ticket-card-meta">${t.team} &middot; ${t.sla_minutes}m SLA</div>
      `;
      card.querySelector(".ticket-card-title").textContent = t.title;
      card.addEventListener("click", () => {
        state.selectedId = t.id;
        renderTicketList();
        renderDetail(t);
      });
      els.ticketList.appendChild(card);
    }
  }

  function renderDetail(ticket) {
    if (!ticket) {
      els.detailEmpty.classList.remove("hidden");
      els.detailContent.classList.add("hidden");
      return;
    }

    els.detailEmpty.classList.add("hidden");
    els.detailContent.classList.remove("hidden");

    els.detailId.textContent = ticket.id;
    const sevLabels = { P1: "P1 Critical", P2: "P2 High", P3: "P3 Normal" };
    els.detailSevBadge.textContent = sevLabels[ticket.severity] || ticket.severity;
    els.detailSevBadge.className = `sev-badge sev-${ticket.severity}`;
    els.detailSla.textContent = `${ticket.sla_minutes}m SLA`;
    els.detailTitle.textContent = ticket.title;
    els.detailCaller.textContent = `Reported by ${ticket.caller} • Updated ${ticket.updated_at}`;
    els.exportReportLink.href = `/api/tickets/${encodeURIComponent(ticket.id)}/report`;

    els.detailStatusSelect.value = ticket.status;
    els.detailSeveritySelect.value = ticket.severity;
    els.detailTeamSelect.value = ticket.team;
    els.detailCategory.textContent = ticket.category;
    els.detailService.textContent = ticket.service;

    els.detailSignals.innerHTML = "";
    for (const sig of ticket.signals || []) {
      const span = document.createElement("span");
      span.className = "signal-chip";
      span.textContent = sig;
      els.detailSignals.appendChild(span);
    }

    els.detailSummary.innerHTML = "";
    for (const bullet of ticket.summary_bullets || []) {
      const li = document.createElement("li");
      li.textContent = bullet;
      els.detailSummary.appendChild(li);
    }

    els.detailTranscript.textContent = ticket.transcript;

    const steps = ticket.runbook_steps || [];
    const doneSteps = steps.filter((s) => s.done).length;
    const pct = steps.length ? Math.round((doneSteps / steps.length) * 100) : 0;
    els.runbookProgress.textContent = `${doneSteps} of ${steps.length} done`;
    els.runbookBar.style.width = `${pct}%`;

    els.detailRunbook.innerHTML = "";
    for (const step of steps) {
      const label = document.createElement("label");
      label.className = `runbook-item${step.done ? " done" : ""}`;
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(step.done);
      cb.addEventListener("change", async () => {
        const updatedSteps = steps.map((s) =>
          s.id === step.id ? { ...s, done: cb.checked } : s
        );
        await updateSelectedTicket({ runbook_steps: updatedSteps });
      });
      const textSpan = document.createElement("span");
      textSpan.textContent = step.label;
      label.append(cb, textSpan);
      els.detailRunbook.appendChild(label);
    }

    els.aiKeyBanner.classList.add("hidden");
    els.aiAnalysisBox.textContent =
      ticket.ai_analysis ||
      "Click Generate for root-cause hypothesis & customer comms (uses local fallback if cloud key is not set).";

    els.detailEvents.innerHTML = "";
    for (const ev of ticket.events || []) {
      const li = document.createElement("li");
      const left = document.createElement("span");
      left.textContent = `${ev.actor}: ${ev.action}`;
      const right = document.createElement("span");
      right.className = "muted";
      right.textContent = ev.created_at.replace("T", " ").replace("Z", "");
      li.append(left, right);
      els.detailEvents.appendChild(li);
    }
    updateSlaCountdown();
  }

  function selectedTicket() {
    return state.tickets.find((t) => t.id === state.selectedId) || null;
  }

  async function loadTickets(selectFirst = false) {
    const data = await api("/api/tickets");
    state.tickets = data.tickets;
    renderAnalytics(data.metrics);

    if (selectFirst && state.tickets.length && !state.selectedId) {
      state.selectedId = state.tickets[0].id;
    }
    if (!selectedTicket() && state.tickets.length) {
      state.selectedId = state.tickets[0].id;
    }
    renderTicketList();
    renderDetail(selectedTicket());
  }

  async function submitTranscript(transcript, caller, { queueReply = false } = {}) {
    const res = await api("/api/intake", {
      method: "POST",
      body: JSON.stringify({ transcript, caller }),
    });
    state.selectedId = res.ticket.id;
    await loadTickets();
    showToast(`Logged ${res.ticket.id} as ${res.ticket.severity} (${res.ticket.team})`);
    speak(res.ticket.spoken_brief, { queue: queueReply });
  }

  async function updateSelectedTicket(updates) {
    const t = selectedTicket();
    if (!t) return;
    await api(`/api/tickets/${encodeURIComponent(t.id)}`, {
      method: "PATCH",
      body: JSON.stringify(updates),
    });
    await loadTickets();
  }

  async function runVoiceCommand(command) {
    const t = selectedTicket();
    if (!t) {
      showToast("Select a ticket first.");
      return;
    }
    const res = await api(`/api/tickets/${encodeURIComponent(t.id)}/command`, {
      method: "POST",
      body: JSON.stringify({ command }),
    });
    els.commandFeedback.textContent = res.message;
    await loadTickets();
    speak(res.spoken_text || res.message);
  }

  function simulatePresetCall(presetKey) {
    const preset = PRESET_CALLS[presetKey];
    if (!preset) return;
    clearInterval(state.simTimer);

    els.callerInput.value = preset.caller;
    els.transcriptInput.value = "";
    const words = preset.transcript.split(" ");
    let idx = 0;

    els.voiceOrb.className = "voice-orb sim";
    els.callStatusText.textContent = `Inbound call: ${preset.caller}`;
    setEqMode("speaking");

    // 2-way voice simulation: speak customer's report aloud while streaming transcript, then AI replies
    speak(preset.transcript, { pitch: 1.12, rate: 1.08 });

    state.simTimer = setInterval(async () => {
      if (idx < words.length) {
        els.transcriptInput.value += (idx === 0 ? "" : " ") + words[idx];
        idx += 1;
      } else {
        clearInterval(state.simTimer);
        els.voiceOrb.className = "voice-orb";
        els.callStatusText.textContent = "Ready for caller or simulation";
        await submitTranscript(preset.transcript, preset.caller, { queueReply: true });
      }
    }, 55);
  }

  // Navigation tabs
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-view]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const view = btn.dataset.view;
      if (view === "analytics") {
        els.viewHeading.textContent = "SLA & Overview";
        els.viewDesk.classList.add("hidden");
        els.viewAnalytics.classList.remove("hidden");
      } else {
        els.viewHeading.textContent = "Live Call Desk";
        els.viewAnalytics.classList.add("hidden");
        els.viewDesk.classList.remove("hidden");
      }
    });
  });

  // Event bindings
  els.micBtn.addEventListener("click", () => {
    if (!state.recognition) return;
    if (state.recording) state.recognition.stop();
    else state.recognition.start();
  });

  els.cmdMicBtn.addEventListener("click", listenSingleCommand);

  els.ttsToggleBtn.addEventListener("click", () => {
    state.ttsEnabled = !state.ttsEnabled;
    els.ttsLabel.textContent = state.ttsEnabled ? "Audio On" : "Audio Off";
    if (!state.ttsEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setEqMode("");
    }
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => simulatePresetCall(btn.dataset.preset));
  });

  els.intakeForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const transcript = els.transcriptInput.value.trim();
    const caller = els.callerInput.value.trim() || "Inbound Caller";
    if (!transcript) {
      showToast("Speak, select a demo call, or type an issue first.");
      return;
    }
    await submitTranscript(transcript, caller);
  });

  els.clearTranscriptBtn.addEventListener("click", () => {
    clearInterval(state.simTimer);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    els.voiceOrb.className = "voice-orb";
    setEqMode("");
    els.callStatusText.textContent = "Ready for caller or simulation";
    els.transcriptInput.value = "";
  });

  els.commandForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const cmd = els.commandInput.value.trim();
    if (!cmd) return;
    els.commandInput.value = "";
    await runVoiceCommand(cmd);
  });

  document.querySelectorAll("[data-cmd]").forEach((btn) => {
    btn.addEventListener("click", () => runVoiceCommand(btn.dataset.cmd));
  });

  document.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.filter = btn.dataset.filter;
      renderTicketList();
    });
  });

  els.searchInput.addEventListener("input", () => {
    state.search = els.searchInput.value;
    renderTicketList();
  });

  els.detailStatusSelect.addEventListener("change", () =>
    updateSelectedTicket({ status: els.detailStatusSelect.value })
  );

  els.detailTeamSelect.addEventListener("change", () =>
    updateSelectedTicket({ team: els.detailTeamSelect.value })
  );

  els.speakBriefBtn.addEventListener("click", () => {
    const t = selectedTicket();
    if (t) speak(t.spoken_brief);
  });

  els.webhookPreviewBtn.addEventListener("click", () => {
    const t = selectedTicket();
    if (!t) return;
    const payload = {
      event: "voiceops.incident.triaged",
      ticket_id: t.id,
      severity: t.severity,
      sla_minutes: t.sla_minutes,
      service: t.service,
      assigned_team: t.team,
      signals: t.signals,
      slack_text: t.escalation_message,
    };
    els.webhookJsonBox.textContent = JSON.stringify(payload, null, 2);
    els.webhookModal.classList.remove("hidden");
  });

  els.closeWebhookBtn.addEventListener("click", () => els.webhookModal.classList.add("hidden"));
  els.openProvidersBtn.addEventListener("click", () => els.providersModal.classList.remove("hidden"));
  els.closeProvidersBtn.addEventListener("click", () => els.providersModal.classList.add("hidden"));

  els.copyEscalationBtn.addEventListener("click", async () => {
    const t = selectedTicket();
    if (!t) return;
    try {
      await navigator.clipboard.writeText(t.escalation_message);
      showToast("Slack escalation brief copied!");
    } catch {
      showToast("Clipboard unavailable");
    }
  });

  els.aiEnhanceBtn.addEventListener("click", async () => {
    const t = selectedTicket();
    if (!t) return;
    els.aiEnhanceBtn.disabled = true;
    els.aiEnhanceBtn.textContent = "Working...";
    try {
      const res = await api(`/api/tickets/${encodeURIComponent(t.id)}/ai-enhance`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadTickets();
      if (!res.key_set) {
        els.aiKeyBanner.textContent = res.message;
        els.aiKeyBanner.classList.remove("hidden");
      } else {
        els.aiKeyBanner.classList.add("hidden");
      }
      els.aiAnalysisBox.textContent = res.analysis;
    } finally {
      els.aiEnhanceBtn.disabled = false;
      els.aiEnhanceBtn.textContent = "Generate";
    }
  });

  // Boot
  initSpeechRecognition();
  refreshHealth();
  loadTickets(true);
  setInterval(updateSlaCountdown, 1000);
})();
