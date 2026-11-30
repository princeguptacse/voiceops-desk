(() => {
  const PRESET_CALLS = {
    checkout: {
      caller: "Neha S. (VP Commerce)",
      transcript:
        "Alert! Our Checkout API in ap-south is throwing 502 and 504 errors for 45% of UPI payments. Over 850 customers are stuck on the payment screen with 15 second timeouts.",
    },
    sso: {
      caller: "Liam W. (Enterprise IT)",
      transcript:
        "Hi support, we are seeing an intermittent SSO login loop on Auth Gateway since the morning deploy. Around 40 accounts in Europe are getting 401 unauthorized errors.",
    },
    billing: {
      caller: "Rohan V. (Accounting)",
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
    simulating: false,
    recognition: null,
    simTimer: null,
    wavePhase: 0,
  };

  const els = {
    voicePill: document.getElementById("voice-pill"),
    aiPill: document.getElementById("ai-pill"),
    ttsToggleBtn: document.getElementById("tts-toggle-btn"),
    listeningBadge: document.getElementById("listening-badge"),
    waveform: document.getElementById("waveform"),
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
    kpiP1: document.getElementById("kpi-p1"),
    kpiResolved: document.getElementById("kpi-resolved"),
    searchInput: document.getElementById("search-input"),
    ticketList: document.getElementById("ticket-list"),
    detailEmpty: document.getElementById("detail-empty"),
    detailContent: document.getElementById("detail-content"),
    detailId: document.getElementById("detail-id"),
    detailSevBadge: document.getElementById("detail-sev-badge"),
    detailSla: document.getElementById("detail-sla"),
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
    showToast._t = setTimeout(() => els.toast.classList.add("hidden"), 2800);
  }

  function speak(text) {
    if (!state.ttsEnabled || !("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.02;
    utter.pitch = 1.0;
    window.speechSynthesis.speak(utter);
  }

  async function api(url, options = {}) {
    const resp = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || "Request failed");
    }
    return data;
  }

  function drawEqualizer() {
    const ctx = els.waveform.getContext("2d");
    const w = els.waveform.width;
    const h = els.waveform.height;
    ctx.clearRect(0, 0, w, h);

    const active = state.recording || state.simulating;
    state.wavePhase += active ? 0.16 : 0.04;

    const bars = 44;
    const gap = w / bars;
    const barW = Math.max(4, gap * 0.52);

    ctx.fillStyle = state.recording ? "#dc2626" : state.simulating ? "#0d9488" : "#cbd5e1";

    for (let i = 0; i < bars; i++) {
      const env = Math.sin((i / (bars - 1)) * Math.PI);
      const wave = Math.abs(Math.sin(i * 0.42 + state.wavePhase) * Math.cos(i * 0.17 - state.wavePhase * 0.7));
      const barH = active ? 8 + wave * (h - 14) * (0.45 + 0.55 * env) : 6 + wave * 10 * env;
      const x = i * gap + (gap - barW) / 2;
      const y = (h - barH) / 2;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, y, barW, barH, 3);
      } else {
        ctx.rect(x, y, barW, barH);
      }
      ctx.fill();
    }
    requestAnimationFrame(drawEqualizer);
  }

  function updateListeningBadge() {
    if (state.recording) {
      els.listeningBadge.textContent = "Listening";
      els.listeningBadge.className = "badge badge-live";
    } else if (state.simulating) {
      els.listeningBadge.textContent = "Call Streaming";
      els.listeningBadge.className = "badge badge-sim";
    } else {
      els.listeningBadge.textContent = "Ready";
      els.listeningBadge.className = "badge badge-idle";
    }
  }

  function initSpeechRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      els.voicePill.textContent = "Voice: Sample & Text Mode";
      els.voicePill.className = "pill pill-info";
      els.micBtn.disabled = true;
      els.micBtnLabel.textContent = "Mic Unsupported in Browser";
      els.micHint.textContent =
        "Use Chrome/Edge for live mic speech, or click any sample inbound call card below.";
      return;
    }

    els.voicePill.textContent = "Voice: Mic + Speech Ready";
    els.voicePill.className = "pill pill-info";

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
      updateListeningBadge();
    };

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalBuffer += piece + " ";
        } else {
          interim += piece;
        }
      }
      els.transcriptInput.value = (finalBuffer + interim).trim();
    };

    rec.onerror = (event) => {
      showToast(`Mic notice: ${event.error}. You can use a sample call or type instead.`);
      state.recording = false;
      els.micBtnLabel.textContent = "Tap to Speak (Mic)";
      els.micBtn.classList.remove("recording");
      updateListeningBadge();
    };

    rec.onend = () => {
      state.recording = false;
      els.micBtnLabel.textContent = "Tap to Speak (Mic)";
      els.micBtn.classList.remove("recording");
      updateListeningBadge();
    };

    state.recognition = rec;
  }

  async function refreshHealth() {
    try {
      const health = await api("/api/health");
      const p = health.providers;
      if (p.cloud_ai_ready) {
        els.aiPill.textContent = `Cloud AI: Connected (${p.llm_provider})`;
        els.aiPill.className = "pill pill-ok";
      } else {
        els.aiPill.textContent = "Cloud AI: key not set (Local Mode)";
        els.aiPill.className = "pill pill-warn";
      }
    } catch {
      els.aiPill.textContent = "Cloud AI: Offline";
    }
  }

  function renderMetrics(metrics) {
    if (!metrics) return;
    els.kpiOpen.textContent = metrics.open;
    els.kpiP1.textContent = metrics.p1_critical;
    els.kpiResolved.textContent = metrics.resolved;
  }

  function renderTicketList() {
    const q = state.search.trim().toLowerCase();
    const filtered = state.tickets.filter((t) => {
      if (state.filter === "Resolved" && t.status !== "Resolved") return false;
      if (["P1", "P2", "P3"].includes(state.filter) && t.severity !== state.filter) return false;
      if (!q) return true;
      return [t.id, t.title, t.service, t.team, t.caller, t.transcript]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });

    els.ticketList.innerHTML = "";
    if (!filtered.length) {
      els.ticketList.innerHTML = '<div class="empty-state">No incidents match this filter.</div>';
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
        <div class="ticket-card-meta">
          <span>${t.service} &middot; ${t.team}</span>
          <span>SLA ${t.sla_minutes}m</span>
        </div>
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
    els.detailSla.textContent = `SLA: ${ticket.sla_minutes}m`;
    els.detailTitle.textContent = ticket.title;
    els.detailCaller.textContent = `Reported by ${ticket.caller} • Last updated ${ticket.updated_at}`;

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
    els.runbookProgress.textContent = `${doneSteps} of ${steps.length} completed`;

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
      'Click "Run Cloud AI Deep-Dive" to generate root-cause & customer comms synthesis (automatically uses local triage fallback if no API key is set).';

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
    renderMetrics(data.metrics);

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
    showToast(`Logged ${res.ticket.id} as ${res.ticket.severity} (${res.ticket.team})`);
    speak(res.ticket.spoken_brief);
  }

  async function updateSelectedTicket(updates) {
    const t = selectedTicket();
    if (!t) return;
    const res = await api(`/api/tickets/${encodeURIComponent(t.id)}`, {
      method: "PATCH",
      body: JSON.stringify(updates),
    });
    renderMetrics(res.metrics);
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
    renderMetrics(res.metrics);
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

    state.simulating = true;
    updateListeningBadge();

    state.simTimer = setInterval(async () => {
      if (idx < words.length) {
        els.transcriptInput.value += (idx === 0 ? "" : " ") + words[idx];
        idx += 1;
      } else {
        clearInterval(state.simTimer);
        state.simulating = false;
        updateListeningBadge();
        await submitTranscript(preset.transcript, preset.caller);
      }
    }, 45);
  }

  // Event bindings
  els.micBtn.addEventListener("click", () => {
    if (!state.recognition) return;
    if (state.recording) state.recognition.stop();
    else state.recognition.start();
  });

  els.stopSpeakBtn.addEventListener("click", () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    showToast("Voice playback muted");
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
    const caller = els.callerInput.value.trim() || "Inbound Voice Caller";
    if (!transcript) {
      showToast("Please speak, click a sample call, or type a message first.");
      return;
    }
    await submitTranscript(transcript, caller);
  });

  els.clearTranscriptBtn.addEventListener("click", () => {
    clearInterval(state.simTimer);
    state.simulating = false;
    updateListeningBadge();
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
      showToast("Slack escalation brief copied!");
    } catch {
      showToast("Clipboard unavailable — copy from Summary section");
    }
  });

  els.aiEnhanceBtn.addEventListener("click", async () => {
    const t = selectedTicket();
    if (!t) return;
    els.aiEnhanceBtn.disabled = true;
    els.aiEnhanceBtn.textContent = "Synthesizing...";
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
      els.aiEnhanceBtn.textContent = "Run Cloud AI Deep-Dive";
    }
  });

  // Boot
  initSpeechRecognition();
  drawEqualizer();
  refreshHealth();
  loadTickets(true);
})();
