// ==UserScript==
// @name         Futu Quote Dashboard
// @namespace    futu.quote.dashboard
// @version      2.0
// @match        https://www.futunn.com/stock/01810-HK
// @grant        none
// ==/UserScript==

(function () {
  const CONFIG_STORAGE_KEY = "futu.quote.dashboard.config"
  const CONFIG_HISTORY_STORAGE_KEY = "futu.quote.dashboard.config.history"
  const DEFAULT_CONFIG = {
    ALERT_HIGH: 35,
    ALERT_LOW: 30.5,
    COST_PRICE: 31.42,
    SHARES: 800
  }

  const normalizeConfig = (candidate) => ({
    ALERT_HIGH: Number.isFinite(Number(candidate?.ALERT_HIGH))
      ? Number(candidate.ALERT_HIGH)
      : DEFAULT_CONFIG.ALERT_HIGH,
    ALERT_LOW: Number.isFinite(Number(candidate?.ALERT_LOW))
      ? Number(candidate.ALERT_LOW)
      : DEFAULT_CONFIG.ALERT_LOW,
    COST_PRICE: Number.isFinite(Number(candidate?.COST_PRICE))
      ? Number(candidate.COST_PRICE)
      : DEFAULT_CONFIG.COST_PRICE,
    SHARES: Number.isInteger(Number(candidate?.SHARES)) && Number(candidate.SHARES) > 0
      ? Number(candidate.SHARES)
      : DEFAULT_CONFIG.SHARES
  })

  const loadConfig = () => {
    try {
      const raw = localStorage.getItem(CONFIG_STORAGE_KEY)
      if (!raw) return { ...DEFAULT_CONFIG }
      return normalizeConfig(JSON.parse(raw))
    } catch {
      return { ...DEFAULT_CONFIG }
    }
  }

  const saveConfig = (config) => {
    try {
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config))
      return { ok: true }
    } catch {
      return { ok: false }
    }
  }

  const loadConfigHistory = () => {
    try {
      const raw = localStorage.getItem(CONFIG_HISTORY_STORAGE_KEY)
      if (!raw) return []
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  const saveConfigHistory = (history) => {
    try {
      localStorage.setItem(CONFIG_HISTORY_STORAGE_KEY, JSON.stringify(history))
      return { ok: true }
    } catch {
      return { ok: false }
    }
  }

  let activeConfig = loadConfig()
  let draftConfig = { ...activeConfig }
  let configHistory = loadConfigHistory()

  let ALERT_HIGH = activeConfig.ALERT_HIGH
  let ALERT_LOW = activeConfig.ALERT_LOW
  let COST_PRICE = activeConfig.COST_PRICE
  let SHARES = activeConfig.SHARES

  // Notification control
  const NOTIFY_COOLDOWN = 5000
  let lastState = "normal"
  let lastNotifyTime = 0
  let pendingPrice = null
  let pendingState = null

  document.body.style.display = "none"

  if (Notification.permission !== "granted") {
    Notification.requestPermission()
  }

  const root = document.createElement("div")
  document.documentElement.appendChild(root)

  const style = document.createElement("link")
  style.rel = "stylesheet"
  style.href = "https://cdn.jsdelivr.net/npm/tailwindcss@2.2.19/dist/tailwind.min.css"
  document.head.appendChild(style)

  root.innerHTML = `
    <div class="min-h-screen bg-gray-900 text-white flex items-center justify-center">
      <div class="bg-gray-800 rounded-2xl shadow-xl p-8 w-[30rem] space-y-6">

        <div class="text-center">
          <div class="text-gray-400 text-sm">Current Price</div>
          <div id="price" class="text-4xl font-bold mt-1">--</div>
        </div>

        <div class="grid grid-cols-4 gap-3 text-center text-sm">
          <div class="bg-gray-700 rounded-lg p-3">
            <div class="text-gray-400">Alert High</div>
            <input id="alertHigh" class="bg-transparent w-full text-center font-semibold" value="${ALERT_HIGH}">
          </div>
          <div class="bg-gray-700 rounded-lg p-3">
            <div class="text-gray-400">Alert Low</div>
            <input id="alertLow" class="bg-transparent w-full text-center font-semibold" value="${ALERT_LOW}">
          </div>
          <div class="bg-gray-700 rounded-lg p-3">
            <div class="text-gray-400">Cost</div>
            <input id="cost" class="bg-transparent w-full text-center font-semibold" value="${COST_PRICE}">
          </div>
          <div class="bg-gray-700 rounded-lg p-3">
            <div class="text-gray-400">Shares</div>
            <input id="shares" class="bg-transparent w-full text-center font-semibold" value="${SHARES}">
          </div>
        </div>

        <div class="grid grid-cols-3 gap-4 text-center">
          <div class="bg-gray-700 rounded-lg p-4">
            <div class="text-xs text-gray-400">Today Change</div>
            <div id="change" class="text-lg font-semibold">--</div>
          </div>
          <div class="bg-gray-700 rounded-lg p-4">
            <div class="text-xs text-gray-400">P/L %</div>
            <div id="plPercent" class="text-lg font-semibold">--</div>
          </div>
          <div class="bg-gray-700 rounded-lg p-4">
            <div class="text-xs text-gray-400">Per Share</div>
            <div id="plPer" class="text-lg font-semibold">--</div>
          </div>
        </div>

        <div class="bg-gray-700 rounded-lg p-5 text-center">
          <div class="text-xs text-gray-400">Total P/L</div>
          <div id="plTotal" class="text-3xl font-bold">--</div>
        </div>

        <div class="flex items-center justify-center gap-3">
          <button id="saveBtn" class="px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150">
            Save
          </button>
          <button id="undoBtn" class="px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150" disabled>
            Undo (5s)
          </button>
        </div>
        <div id="saveState" class="text-center text-xs text-slate-300 h-4">
          Edit values then click Save
        </div>
        <div class="bg-gray-700 rounded-lg p-3 space-y-2">
          <div class="text-xs text-gray-400">Save History (latest first)</div>
          <div id="historyList" class="text-xs text-gray-300 space-y-1 max-h-36 overflow-y-auto"></div>
        </div>
      </div>
    </div>
  `

  const saveStateEl = document.getElementById("saveState")
  const saveBtnEl = document.getElementById("saveBtn")
  const undoBtnEl = document.getElementById("undoBtn")
  const historyListEl = document.getElementById("historyList")

  const SAVE_STATE_CLASS_MAP = {
    neutral: "text-center text-xs text-slate-300 h-4",
    info: "text-center text-xs text-cyan-300 h-4",
    success: "text-center text-xs text-emerald-300 h-4",
    warning: "text-center text-xs text-amber-300 h-4",
    error: "text-center text-xs text-rose-300 h-4"
  }

  const showSaveState = (message, tone = "neutral") => {
    saveStateEl.textContent = message
    saveStateEl.className = SAVE_STATE_CLASS_MAP[tone] || SAVE_STATE_CLASS_MAP.neutral
  }

  const formatDateTime = (iso) => {
    const date = new Date(iso)
    if (!Number.isFinite(date.getTime())) {
      return "----/--/-- --:--:--"
    }

    const year = date.getFullYear()
    const month = (date.getMonth() + 1).toString().padStart(2, "0")
    const day = date.getDate().toString().padStart(2, "0")

    const time = [
      date.getHours().toString().padStart(2, "0"),
      date.getMinutes().toString().padStart(2, "0"),
      date.getSeconds().toString().padStart(2, "0")
    ].join(":")

    return `${year}-${month}-${day} ${time}`
  }

  const formatHistorySummary = (prevConfig, nextConfig) => {
    const parts = []
    if (prevConfig.ALERT_HIGH !== nextConfig.ALERT_HIGH) {
      parts.push(`High ${prevConfig.ALERT_HIGH} -> ${nextConfig.ALERT_HIGH}`)
    }
    if (prevConfig.ALERT_LOW !== nextConfig.ALERT_LOW) {
      parts.push(`Low ${prevConfig.ALERT_LOW} -> ${nextConfig.ALERT_LOW}`)
    }
    if (prevConfig.COST_PRICE !== nextConfig.COST_PRICE) {
      parts.push(`Cost ${prevConfig.COST_PRICE} -> ${nextConfig.COST_PRICE}`)
    }
    if (prevConfig.SHARES !== nextConfig.SHARES) {
      parts.push(`Shares ${prevConfig.SHARES} -> ${nextConfig.SHARES}`)
    }
    return parts.length > 0 ? parts.join(", ") : "No field changes"
  }

  const renderHistory = () => {
    const recent = configHistory.slice().reverse()
    const rows = []

    recent.forEach((entry) => {
      if (!entry || typeof entry !== "object") return
      if (!entry.prevConfig || typeof entry.prevConfig !== "object") return
      if (!entry.nextConfig || typeof entry.nextConfig !== "object") return

      const row = document.createElement("div")
      row.textContent = `[${formatDateTime(entry.timestamp)}] ${formatHistorySummary(
        normalizeConfig(entry.prevConfig),
        normalizeConfig(entry.nextConfig)
      )}`
      rows.push(row)
    })

    if (rows.length === 0) {
      const empty = document.createElement("div")
      empty.className = "text-gray-500"
      empty.textContent = "No saved history yet"
      historyListEl.replaceChildren(empty)
      return
    }

    historyListEl.replaceChildren(...rows)
  }

  renderHistory()

  const readDraftConfigFromInputs = () => {
    const nextAlertHigh = Number.parseFloat(document.getElementById("alertHigh").value)
    const nextAlertLow = Number.parseFloat(document.getElementById("alertLow").value)
    const nextCost = Number.parseFloat(document.getElementById("cost").value)
    const nextShares = Number.parseInt(document.getElementById("shares").value, 10)

    if (
      !Number.isFinite(nextAlertHigh) ||
      !Number.isFinite(nextAlertLow) ||
      !Number.isFinite(nextCost) ||
      !Number.isInteger(nextShares) ||
      nextShares <= 0
    ) {
      return { ok: false, message: "Waiting for valid numbers..." }
    }

    return {
      ok: true,
      value: {
        ALERT_HIGH: nextAlertHigh,
        ALERT_LOW: nextAlertLow,
        COST_PRICE: nextCost,
        SHARES: nextShares
      }
    }
  }

  const configsEqual = (left, right) => {
    return (
      left.ALERT_HIGH === right.ALERT_HIGH &&
      left.ALERT_LOW === right.ALERT_LOW &&
      left.COST_PRICE === right.COST_PRICE &&
      left.SHARES === right.SHARES
    )
  }

  const handleDraftInput = () => {
    if (pendingCommit) {
      cancelPendingSave("Pending save cancelled due to edits", "info")
    }

    const parsed = readDraftConfigFromInputs()
    if (!parsed.ok) {
      showSaveState(parsed.message, "warning")
      applyActionButtonState()
      return
    }

    draftConfig = parsed.value

    if (configsEqual(draftConfig, activeConfig)) {
      showSaveState("No changes to save", "neutral")
    } else {
      showSaveState("Unsaved changes", "info")
    }

    applyActionButtonState()
  }

  const SAVE_DELAY_MS = 5000
  let pendingCommit = null
  let pendingCommitSequence = 0

  const SAVE_BTN_ENABLED_CLASS = "px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 bg-blue-600 hover:bg-blue-500 text-white shadow-sm"
  const SAVE_BTN_DISABLED_CLASS = "px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 bg-gray-700 text-gray-400 opacity-60 cursor-not-allowed"
  const SAVE_BTN_PENDING_CLASS = "px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 bg-blue-700 text-blue-100 opacity-95 cursor-wait"
  const UNDO_BTN_ENABLED_CLASS = "px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 bg-gray-600 hover:bg-gray-500 text-white shadow-sm"
  const UNDO_BTN_DISABLED_CLASS = "px-4 py-2 rounded-lg text-sm font-semibold transition-colors duration-150 bg-gray-700 text-gray-400 opacity-60 cursor-not-allowed"

  const applyActionButtonState = () => {
    if (pendingCommit) {
      saveBtnEl.disabled = true
      saveBtnEl.textContent = "Saving..."
      saveBtnEl.className = SAVE_BTN_PENDING_CLASS

      undoBtnEl.disabled = false
      undoBtnEl.className = UNDO_BTN_ENABLED_CLASS
      return
    }

    const parsed = readDraftConfigFromInputs()
    const canSave = parsed.ok && !configsEqual(parsed.value, activeConfig)

    saveBtnEl.disabled = !canSave
    saveBtnEl.textContent = "Save"
    saveBtnEl.className = canSave ? SAVE_BTN_ENABLED_CLASS : SAVE_BTN_DISABLED_CLASS

    undoBtnEl.disabled = true
    undoBtnEl.className = UNDO_BTN_DISABLED_CLASS
  }

  const clearPendingCommitTimers = () => {
    if (!pendingCommit) return
    clearTimeout(pendingCommit.commitTimerId)
    clearInterval(pendingCommit.countdownTimerId)
  }

  const finalizePendingSave = (sequence) => {
    if (!pendingCommit || pendingCommit.sequence !== sequence) return

    const committingSave = pendingCommit
    const { prevConfig, nextConfig } = committingSave
    clearPendingCommitTimers()
    pendingCommit = null

    activeConfig = { ...nextConfig }
    draftConfig = { ...nextConfig }

    ALERT_HIGH = activeConfig.ALERT_HIGH
    ALERT_LOW = activeConfig.ALERT_LOW
    COST_PRICE = activeConfig.COST_PRICE
    SHARES = activeConfig.SHARES

    let message = "Config saved"
    let messageTone = "success"

    try {
      const configWrite = saveConfig(activeConfig)

      const record = {
        timestamp: new Date().toISOString(),
        prevConfig,
        nextConfig
      }
      configHistory.push(record)
      const historyWrite = saveConfigHistory(configHistory)

      if (!historyWrite.ok) {
        configHistory.pop()
      }

      if (!configWrite.ok && !historyWrite.ok) {
        message = "Saved in memory only (storage unavailable)"
        messageTone = "error"
      } else if (!configWrite.ok) {
        message = "Saved, but config persistence failed"
        messageTone = "warning"
      } else if (!historyWrite.ok) {
        message = "Saved, but history persistence failed"
        messageTone = "warning"
      }
    } finally {
      showSaveState(message, messageTone)
      renderHistory()
      applyActionButtonState()
    }
  }

  const cancelPendingSave = (message, tone = "neutral") => {
    if (!pendingCommit) return
    clearPendingCommitTimers()
    pendingCommit = null
    showSaveState(message, tone)
    applyActionButtonState()
  }

  const scheduleSave = () => {
    const parsed = readDraftConfigFromInputs()
    if (!parsed.ok) {
      showSaveState(parsed.message, "warning")
      applyActionButtonState()
      return
    }

    draftConfig = parsed.value

    if (configsEqual(draftConfig, activeConfig)) {
      showSaveState("No changes to save", "neutral")
      applyActionButtonState()
      return
    }

    if (pendingCommit) cancelPendingSave("Previous pending save replaced", "info")

    const sequence = ++pendingCommitSequence
    const dueAt = Date.now() + SAVE_DELAY_MS

    pendingCommit = {
      sequence,
      prevConfig: { ...activeConfig },
      nextConfig: { ...draftConfig },
      dueAt,
      countdownTimerId: null,
      commitTimerId: null
    }

    applyActionButtonState()

    let countdownTimerId = null
    const updateCountdown = () => {
      if (!pendingCommit || pendingCommit.sequence !== sequence) {
        if (countdownTimerId !== null) {
          clearInterval(countdownTimerId)
        }
        return
      }

      const remainMs = Math.max(0, dueAt - Date.now())
      const remainSec = Math.ceil(remainMs / 1000)
      showSaveState(`Saving in ${remainSec}s... Click Undo to cancel`, "info")
    }

    updateCountdown()
    countdownTimerId = setInterval(updateCountdown, 1000)
    pendingCommit.countdownTimerId = countdownTimerId
    pendingCommit.commitTimerId = setTimeout(() => finalizePendingSave(sequence), SAVE_DELAY_MS)
  }

  root.addEventListener("input", handleDraftInput)
  saveBtnEl.addEventListener("click", scheduleSave)
  undoBtnEl.addEventListener("click", () => cancelPendingSave("Save cancelled", "neutral"))

  showSaveState("No changes to save", "neutral")
  applyActionButtonState()

  setInterval(() => {
    const btn = document.querySelector(".refresh")
    if (btn) btn.click()
  }, 1000)

  const open = XMLHttpRequest.prototype.open
  const send = XMLHttpRequest.prototype.send

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._url = url
    return open.call(this, method, url, ...rest)
  }

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("readystatechange", () => {
      if (
        this.readyState === 4 &&
        typeof this._url === "string" &&
        this._url.includes("/quote-api/quote-v2/get-stock-quote")
      ) {
        try {
          const json = JSON.parse(this.responseText)
          const price = parseFloat(json?.data?.priceNominal)
          const changeRatio = json?.data?.changeRatio

          if (!price) return

          const liveCostPrice = draftConfig.COST_PRICE
          const liveShares = draftConfig.SHARES
          const liveAlertHigh = draftConfig.ALERT_HIGH
          const liveAlertLow = draftConfig.ALERT_LOW

          const plPer = price - liveCostPrice
          const plPercent = (plPer / liveCostPrice) * 100
          const plTotal = plPer * liveShares

          const nowTime = new Date()
          const time = [
            nowTime.getHours().toString().padStart(2, '0'),
            nowTime.getMinutes().toString().padStart(2, '0'),
            nowTime.getSeconds().toString().padStart(2, '0')
          ].join(':')

          document.title = `${time} ${changeRatio}/${price}/$${plTotal.toFixed(2)}`

          document.getElementById("price").textContent = price
          document.getElementById("change").textContent = changeRatio
          document.getElementById("plPer").textContent = plPer.toFixed(2)
          document.getElementById("plPercent").textContent = plPercent.toFixed(2) + "%"
          document.getElementById("plTotal").textContent = plTotal.toFixed(2)

          const color = plTotal >= 0 ? "text-green-400" : "text-red-400"

          document.getElementById("plPer").className = "text-lg font-semibold " + color
          document.getElementById("plPercent").className = "text-lg font-semibold " + color
          document.getElementById("plTotal").className = "text-3xl font-bold " + color

          // ===== Notification logic =====
          let currentState = "normal"
          if (price > liveAlertHigh) currentState = "high"
          else if (price < liveAlertLow) currentState = "low"

          if (Notification.permission === "granted") {
            const now = Date.now()

            const firstBreakout =
              currentState !== "normal" && lastState === "normal"

            if (firstBreakout) {
              lastNotifyTime = now

              new Notification("Price Alert", {
                body: `HK$${price} (${currentState})`,
                tag: "price-alert",
                renotify: true
              })

              pendingPrice = price
              pendingState = currentState
            }

            if (
              currentState !== "normal" &&
              now - lastNotifyTime <= NOTIFY_COOLDOWN
            ) {
              pendingPrice = price
              pendingState = currentState
            }

            if (
              pendingPrice !== null &&
              now - lastNotifyTime > NOTIFY_COOLDOWN
            ) {
              lastNotifyTime = now

              new Notification("Price Alert", {
                body: `HK$${pendingPrice} (${pendingState})`,
                tag: "price-alert",
                renotify: true
              })

              pendingPrice = null
              pendingState = null
            }
          }

          lastState = currentState

        } catch {}
      }
    })

    return send.apply(this, args)
  }
})()
