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
  };

  const els = {
    aiPill: document.getElementById("ai-pill"),
    ttsToggleBtn: document.getElementById("tts-toggle-btn"),
    micBtn: document.getElementById("mic-btn"),
    micBtnLabel: document.getElementById("mic-btn-label"),
    stopSpeakBtn: document.getElementById("stop-speak-btn"),
    micHint: document.getElementById("mic-hint"),
    callerInput: document.getElementById("caller-input"),
    transcriptInput: document.getElementById("transcript-input"),
    intakeForm: document.getElementById("intake-form"),
    clearTranscriptBtn: document.getElementById("clear-transcript-btn"),
    commandForm: document.getElementById("command-form"),
    commandInput: document.getElementById("command-input"),
    commandFeedback: document.getElementById("command-feedback"),
    kpiOpen: document.getElementById("kpi-open"),
    searchInput: document.getElementById("search-input"),
    ticketList: document.getElementById("ticket-list"),
    detailEmpty: document.getElementById("detail-empty"),
    detailContent: document.getElementById("detail-content"),
    detailId: document.getElementById("detail-id"),
    detailSevBadge: document.getElementById("detail-sev-badge"),
    detailTeamPill: document.getElementById("detail-team-pill"),
    detailSla: document.getElementById("detail-sla"),
    detailTitle: document.getElementById("detail-title"),
    detailCaller: document.getElementById("detail-caller"),
    detailStatusSelect: document.getElementById("detail-status-select"),
    detailSeveritySelect: document.getElementById("detail-severity-select"),
    detailTeamSelect: document.getElementById("detail-team-select"),
    detailSignals: document.getElementById("detail-signals"),
    detailSummary: document.getElementById("detail-summary"),
    detailTranscript: document.getElementById("detail-transcript"),
    detailRunbook: document.getElementById("detail-runbook"),
    runbookProgress: document.getElementById("runbook-progress"),
    aiEnhanceBtn: document.getElementById("ai-enhance-btn"),
    aiKeyBanner: document.getElementById("ai-key-banner"),
    aiAnalysisBox: document.getElementById("ai-analysis-box"),
    detailEvents: document.getElementById("detail-events"),
    speakBriefBtn: document.getElementById("speak-brief-btn"),
    copyEscalationBtn: document.getElementById("copy-escalation-btn"),
    toast: document.getElementById("toast"),
  };

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.add("hidden"), 2600);
  }

  function speak(text) {
    if (!state.ttsEnabled || !("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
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
      els.micBtnLabel.textContent = "Mic Unsupported";
      els.micHint.textContent = "Use Chrome/Edge for live voice mic, or click a sample call above.";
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
      els.micBtnLabel.textContent = "Stop Listening";
      els.micBtn.classList.add("recording");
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
      els.micBtnLabel.textContent = "Tap to Speak";
      els.micBtn.classList.remove("recording");
    };

    rec.onend = () => {
      state.recording = false;
      els.micBtnLabel.textContent = "Tap to Speak";
      els.micBtn.classList.remove("recording");
    };

    state.recognition = rec;
  }

  async function refreshHealth() {
    try {
      const health = await api("/api/health");
      const p = health.providers;
      if (p.cloud_ai_ready) {
        els.aiPill.textContent = `Cloud AI: ${p.llm_provider}`;
        els.aiPill.className = "pill pill-ok";
      } else {
        els.aiPill.textContent = "Cloud Key: key not set (Local Mode)";
        els.aiPill.className = "pill pill-warn";
      }
    } catch {
      els.aiPill.textContent = "Offline";
    }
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
      els.ticketList.innerHTML = '<div class="empty-state">No matching tickets.</div>';
      return;
    }

    for (const t of filtered) {
      const card = document.createElement("div");
      card.className = `ticket-card${t.id === state.selectedId ? " active" : ""}`;
      card.innerHTML = `
        <div class="ticket-card-top">
          <div>
            <span class="ticket-id">${t.id}</span>
            <span class="sev-pill sev-${t.severity}">${t.severity}</span>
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
    els.detailSevBadge.textContent = ticket.severity;
    els.detailSevBadge.className = `sev-pill sev-${ticket.severity}`;
    els.detailTeamPill.textContent = ticket.team;
    els.detailSla.textContent = `${ticket.sla_minutes}m SLA`;
    els.detailTitle.textContent = ticket.title;
    els.detailCaller.textContent = `${ticket.caller} • ${ticket.service}`;

    els.detailStatusSelect.value = ticket.status;
    els.detailSeveritySelect.value = ticket.severity;
    els.detailTeamSelect.value = ticket.team;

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
    els.runbookProgress.textContent = `${doneSteps}/${steps.length} done`;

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
    if (ticket.ai_analysis) {
      els.aiAnalysisBox.textContent = ticket.ai_analysis;
      els.aiAnalysisBox.classList.remove("hidden");
    } else {
      els.aiAnalysisBox.classList.add("hidden");
    }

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
  }

  function selectedTicket() {
    return state.tickets.find((t) => t.id === state.selectedId) || null;
  }

  async function loadTickets(selectFirst = false) {
    const data = await api("/api/tickets");
    state.tickets = data.tickets;
    els.kpiOpen.textContent = data.metrics.open;

    if (selectFirst && state.tickets.length && !state.selectedId) {
      state.selectedId = state.tickets[0].id;
    }
    if (!selectedTicket() && state.tickets.length) {
      state.selectedId = state.tickets[0].id;
    }
    renderTicketList();
    renderDetail(selectedTicket());
  }

  async function submitTranscript(transcript, caller) {
    const res = await api("/api/intake", {
      method: "POST",
      body: JSON.stringify({ transcript, caller }),
    });
    state.selectedId = res.ticket.id;
    await loadTickets();
    showToast(`Created ${res.ticket.id} (${res.ticket.severity} · ${res.ticket.team})`);
    speak(res.ticket.spoken_brief);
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

    state.simTimer = setInterval(async () => {
      if (idx < words.length) {
        els.transcriptInput.value += (idx === 0 ? "" : " ") + words[idx];
        idx += 1;
      } else {
        clearInterval(state.simTimer);
        await submitTranscript(preset.transcript, preset.caller);
      }
    }, 35);
  }

  // Event bindings
  els.micBtn.addEventListener("click", () => {
    if (!state.recognition) return;
    if (state.recording) state.recognition.stop();
    else state.recognition.start();
  });

  els.stopSpeakBtn.addEventListener("click", () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    showToast("Audio muted");
  });

  els.ttsToggleBtn.addEventListener("click", () => {
    state.ttsEnabled = !state.ttsEnabled;
    els.ttsToggleBtn.textContent = `Voice Reply: ${state.ttsEnabled ? "ON" : "OFF"}`;
    if (!state.ttsEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => simulatePresetCall(btn.dataset.preset));
  });

  els.intakeForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const transcript = els.transcriptInput.value.trim();
    const caller = els.callerInput.value.trim() || "Customer Call";
    if (!transcript) {
      showToast("Speak, pick a sample, or type a message first.");
      return;
    }
    await submitTranscript(transcript, caller);
  });

  els.clearTranscriptBtn.addEventListener("click", () => {
    clearInterval(state.simTimer);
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

  els.detailSeveritySelect.addEventListener("change", () => {
    const sev = els.detailSeveritySelect.value;
    const sla = sev === "P1" ? 15 : sev === "P2" ? 60 : 240;
    updateSelectedTicket({ severity: sev, sla_minutes: sla });
  });

  els.detailTeamSelect.addEventListener("change", () =>
    updateSelectedTicket({ team: els.detailTeamSelect.value })
  );

  els.speakBriefBtn.addEventListener("click", () => {
    const t = selectedTicket();
    if (t) speak(t.spoken_brief);
  });

  els.copyEscalationBtn.addEventListener("click", async () => {
    const t = selectedTicket();
    if (!t) return;
    try {
      await navigator.clipboard.writeText(t.escalation_message);
      showToast("Brief copied!");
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
      els.aiAnalysisBox.classList.remove("hidden");
    } finally {
      els.aiEnhanceBtn.disabled = false;
      els.aiEnhanceBtn.textContent = "AI Deep-Dive";
    }
  });

  // Boot
  initSpeechRecognition();
  refreshHealth();
  loadTickets(true);
})();
