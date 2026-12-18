"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { useStore } from "@/lib/store-context";
import { buildReceiptHtml, printHtml } from "@/lib/receipt";
import { deleteMyAccount } from "./actions";
import PhotoField from "@/components/PhotoField";
import PdvThemeEditor from "./PdvThemeEditor";

const WEEKDAYS = [
  { value: 0, label: "Dom" },
  { value: 1, label: "Seg" },
  { value: 2, label: "Ter" },
  { value: 3, label: "Qua" },
  { value: 4, label: "Qui" },
  { value: 5, label: "Sex" },
  { value: 6, label: "Sáb" },
];

const PAPER_WIDTHS = [55, 58, 80];

function previewTextColor(hex: string) {
  const luminance =
    parseInt(hex.slice(1, 3), 16) * 0.299 +
    parseInt(hex.slice(3, 5), 16) * 0.587 +
    parseInt(hex.slice(5, 7), 16) * 0.114;
  return luminance > 140 ? "#1e293b" : "#fbbf24";
}

export default function Configuracoes() {
  const store = useStore();
  const router = useRouter();
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Trava de 4 dígitos: vale pra quem abrir essa tela, mesmo usando o
  // mesmo login do dono — pensada pra quando alguém vai cobrir a loja
  // usando a sua própria conta em vez de um acesso separado de equipe.
  const [pinChecking, setPinChecking] = useState(true);
  // O PIN em si nunca chega ao navegador (fica num cofre no banco); aqui só
  // se sabe SE existe, e a conferência é feita pelo servidor.
  const [pinSet, setPinSet] = useState(false);
  const [checkingUnlock, setCheckingUnlock] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [newPin, setNewPin] = useState("");
  const [savingPin, setSavingPin] = useState(false);
  const [pinSaved, setPinSaved] = useState(false);

  const [name, setName] = useState(store.name);
  const [whatsapp, setWhatsapp] = useState(store.whatsapp ?? "");
  const [cnpj, setCnpj] = useState(store.cnpj ?? "");
  const [brandColor, setBrandColor] = useState("#1e3a8a");
  const [accentColor, setAccentColor] = useState("#f59e0b");
  const [logoUrl, setLogoUrl] = useState(store.logo_url ?? "");
  const [savingStore, setSavingStore] = useState(false);
  const [storeSaved, setStoreSaved] = useState(false);

  const [paperWidth, setPaperWidth] = useState(store.receipt_paper_mm ?? 55);
  const [savingPaper, setSavingPaper] = useState(false);
  const [paperSaved, setPaperSaved] = useState(false);

  const [hoursEnabled, setHoursEnabled] = useState(false);
  const [opensAt, setOpensAt] = useState("08:00");
  const [closesAt, setClosesAt] = useState("18:00");
  const [openDays, setOpenDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [manuallyClosed, setManuallyClosed] = useState(false);
  const [savingHours, setSavingHours] = useState(false);
  const [hoursSaved, setHoursSaved] = useState(false);

  const [hideOutOfStock, setHideOutOfStock] = useState(false);
  const [savingHideOutOfStock, setSavingHideOutOfStock] = useState(false);
  const [hideOutOfStockSaved, setHideOutOfStockSaved] = useState(false);

  const [cashbackPercent, setCashbackPercent] = useState("");
  const [referralBonus, setReferralBonus] = useState("");
  const [silverThreshold, setSilverThreshold] = useState("");
  const [goldThreshold, setGoldThreshold] = useState("");
  const [savingLoyalty, setSavingLoyalty] = useState(false);
  const [loyaltySaved, setLoyaltySaved] = useState(false);

  const [interestPercent, setInterestPercent] = useState("");
  const [savingInterest, setSavingInterest] = useState(false);
  const [interestSaved, setInterestSaved] = useState(false);

  const [salesGoal, setSalesGoal] = useState("");
  const [savingGoal, setSavingGoal] = useState(false);
  const [goalSaved, setGoalSaved] = useState(false);

  const [cardInterestEnabled, setCardInterestEnabled] = useState(false);
  const [cardInterestPercent, setCardInterestPercent] = useState("");
  const [savingCardInterest, setSavingCardInterest] = useState(false);
  const [cardInterestSaved, setCardInterestSaved] = useState(false);

  const [feePixPercent, setFeePixPercent] = useState("");
  const [feeCardPercent, setFeeCardPercent] = useState("");
  const [feeBoletoFixed, setFeeBoletoFixed] = useState("");
  const [savingFees, setSavingFees] = useState(false);
  const [feesSaved, setFeesSaved] = useState(false);

  const [accountantToken, setAccountantToken] = useState<string | null>(null);
  const [regeneratingToken, setRegeneratingToken] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const [alertLowStock, setAlertLowStock] = useState(true);
  const [alertStalledOrder, setAlertStalledOrder] = useState(true);
  const [alertDeliveryDelay, setAlertDeliveryDelay] = useState(true);
  const [alertGoalReached, setAlertGoalReached] = useState(true);
  const [weeklySummary, setWeeklySummary] = useState(true);
  const [alertNewComplaint, setAlertNewComplaint] = useState(true);
  const [alertBadReview, setAlertBadReview] = useState(true);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [alertsSaved, setAlertsSaved] = useState(false);

  const [pixKey1, setPixKey1] = useState("");
  const [pixKey1Label, setPixKey1Label] = useState("");
  const [pixKey2, setPixKey2] = useState("");
  const [pixKey2Label, setPixKey2Label] = useState("");
  const [pixReceiverName, setPixReceiverName] = useState("");
  const [pixCity, setPixCity] = useState("");
  const [savingPix, setSavingPix] = useState(false);
  const [pixSaved, setPixSaved] = useState(false);
  // Pix automático do Mercado Pago (confirma o pagamento sozinho no PDV)
  const [mpEnabled, setMpEnabled] = useState(false);
  const [mpTokenSet, setMpTokenSet] = useState(false);
  const [mpAutoFinalize, setMpAutoFinalize] = useState(true);
  const [pixAnimation, setPixAnimation] = useState(true);
  const [mpToken, setMpToken] = useState("");
  const [mpMsg, setMpMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [mpBusy, setMpBusy] = useState<string | null>(null);
  // Tela de descanso do PDV
  const [idleEnabled, setIdleEnabled] = useState(true);
  const [idleMinutes, setIdleMinutes] = useState("1");
  const [idleStyle, setIdleStyle] = useState<"a" | "b" | "c" | "todos">("todos");
  const [savingIdle, setSavingIdle] = useState(false);
  const [idleMsg, setIdleMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const canDelete = confirmText.trim() === store.slug;

  useEffect(() => {
    getSupabase()
      .from("stores")
      .select(
        "business_hours_enabled, opens_at, closes_at, open_days, manually_closed, hide_out_of_stock, brand_color, accent_color, cashback_percent, referral_bonus, loyalty_silver_threshold, loyalty_gold_threshold, credit_interest_percent, sales_goal, alert_low_stock_enabled, alert_stalled_order_enabled, alert_delivery_delay_enabled, alert_goal_reached_enabled, weekly_summary_enabled, complaint_notification_enabled, card_installment_interest_enabled, card_installment_interest_percent, fee_pix_percent, fee_card_percent, fee_boleto_fixed, bad_review_notification_enabled, pix_key_1, pix_key_1_label, pix_key_2, pix_key_2_label, pix_receiver_name, pix_city, settings_pin_set, mp_pix_enabled, mp_token_set, mp_pix_auto_finalize, pdv_idle_enabled, pdv_idle_minutes, pdv_idle_style, pdv_pix_animation_enabled",
      )
      .eq("id", store.id)
      .single()
      .then(({ data }) => {
        if (!data) return;
        setHoursEnabled(data.business_hours_enabled);
        if (data.opens_at) setOpensAt(data.opens_at.slice(0, 5));
        if (data.closes_at) setClosesAt(data.closes_at.slice(0, 5));
        if (data.open_days) setOpenDays(data.open_days);
        setManuallyClosed(data.manually_closed);
        setHideOutOfStock(data.hide_out_of_stock);
        if (data.brand_color) setBrandColor(data.brand_color);
        if (data.accent_color) setAccentColor(data.accent_color);
        setCashbackPercent(data.cashback_percent > 0 ? String(data.cashback_percent) : "");
        setReferralBonus(data.referral_bonus > 0 ? String(data.referral_bonus) : "");
        setSilverThreshold(data.loyalty_silver_threshold > 0 ? String(data.loyalty_silver_threshold) : "");
        setGoldThreshold(data.loyalty_gold_threshold > 0 ? String(data.loyalty_gold_threshold) : "");
        setInterestPercent(data.credit_interest_percent > 0 ? String(data.credit_interest_percent) : "");
        setSalesGoal(data.sales_goal > 0 ? String(data.sales_goal) : "");
        setAlertLowStock(data.alert_low_stock_enabled);
        setAlertStalledOrder(data.alert_stalled_order_enabled);
        setAlertDeliveryDelay(data.alert_delivery_delay_enabled);
        setAlertGoalReached(data.alert_goal_reached_enabled);
        setWeeklySummary(data.weekly_summary_enabled);
        setAlertNewComplaint(data.complaint_notification_enabled);
        setCardInterestEnabled(data.card_installment_interest_enabled);
        setCardInterestPercent(data.card_installment_interest_percent > 0 ? String(data.card_installment_interest_percent) : "");
        setFeePixPercent(data.fee_pix_percent > 0 ? String(data.fee_pix_percent) : "");
        setFeeCardPercent(data.fee_card_percent > 0 ? String(data.fee_card_percent) : "");
        setFeeBoletoFixed(data.fee_boleto_fixed > 0 ? String(data.fee_boleto_fixed) : "");
        setAlertBadReview(data.bad_review_notification_enabled);
        setPixKey1(data.pix_key_1 ?? "");
        setPixKey1Label(data.pix_key_1_label ?? "");
        setPixKey2(data.pix_key_2 ?? "");
        setPixKey2Label(data.pix_key_2_label ?? "");
        setPixReceiverName(data.pix_receiver_name ?? "");
        setPixCity(data.pix_city ?? "");
        setMpEnabled(!!data.mp_pix_enabled);
        setMpTokenSet(!!data.mp_token_set);
        setMpAutoFinalize(data.mp_pix_auto_finalize !== false);
        setPixAnimation(data.pdv_pix_animation_enabled !== false);
        setIdleEnabled(data.pdv_idle_enabled !== false);
        setIdleMinutes(String(data.pdv_idle_minutes ?? 1));
        setIdleStyle((data.pdv_idle_style as "a" | "b" | "c" | "todos") ?? "todos");
        setPinSet(!!data.settings_pin_set);
        setPinChecking(false);
      });
  }, [store.id]);

  // Link do contador: o código fica no cofre, só o dono consegue buscar.
  useEffect(() => {
    getSupabase()
      .rpc("get_accountant_token", { p_store_id: store.id })
      .then(({ data }) => {
        if (typeof data === "string") setAccountantToken(data);
      });
  }, [store.id]);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(`mm_settings_unlocked_${store.id}`) === "1") setUnlocked(true);
    } catch {
      // sessionStorage indisponível (modo privado etc.) — só significa que
      // vai pedir o PIN de novo se a página recarregar, sem problema.
    }
  }, [store.id]);

  async function handleUnlock(e: FormEvent) {
    e.preventDefault();
    if (checkingUnlock) return;
    setPinError(null);
    setCheckingUnlock(true);
    const { data: ok, error: checkError } = await getSupabase().rpc("check_settings_pin", {
      p_store_id: store.id,
      p_pin: pinInput,
    });
    setCheckingUnlock(false);
    if (checkError) {
      setPinError("Não deu pra conferir o PIN agora. Tente de novo.");
      return;
    }
    if (ok === true) {
      setUnlocked(true);
      setPinInput("");
      try {
        sessionStorage.setItem(`mm_settings_unlocked_${store.id}`, "1");
      } catch {
        // sem sessionStorage, só perde o "lembrar" — segue liberado por agora
      }
    } else {
      setPinError("PIN incorreto.");
    }
  }

  async function handleSavePin(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{4}$/.test(newPin)) {
      setError("O PIN precisa ter exatamente 4 números.");
      return;
    }
    setSavingPin(true);
    const { error: pinError2 } = await getSupabase().rpc("set_settings_pin", {
      p_store_id: store.id,
      p_pin: newPin,
    });
    setSavingPin(false);
    if (pinError2) {
      setError("Não deu pra salvar o PIN: " + pinError2.message);
      return;
    }
    setPinSet(true);
    setNewPin("");
    setPinSaved(true);
    setTimeout(() => setPinSaved(false), 2500);
  }

  async function handleRemovePin() {
    if (!window.confirm("Desativar a trava de 4 dígitos? Quem tiver acesso completo vai poder abrir Configurações direto.")) return;
    setSavingPin(true);
    const { error: removeError } = await getSupabase().rpc("set_settings_pin", {
      p_store_id: store.id,
      p_pin: null,
    });
    setSavingPin(false);
    if (removeError) {
      setError("Não deu pra desativar o PIN: " + removeError.message);
      return;
    }
    setPinSet(false);
  }

  // Guarda o token no cofre do servidor (ninguém consegue ler de volta) e liga/desliga o Pix automático
  async function handleSaveMp(e: FormEvent) {
    e.preventDefault();
    setMpMsg(null);
    if (mpEnabled && !mpTokenSet && !mpToken.trim()) {
      setMpMsg({ ok: false, text: "Cole o Access Token do Mercado Pago antes de ligar." });
      return;
    }
    setMpBusy("salvar");
    const supabase = getSupabase();
    if (mpToken.trim()) {
      const { error: tokenError } = await supabase.rpc("set_mp_access_token", { p_store_id: store.id, p_token: mpToken });
      if (tokenError) {
        setMpBusy(null);
        setMpMsg({ ok: false, text: tokenError.message });
        return;
      }
      setMpToken("");
      setMpTokenSet(true);
    }
    const { error: saveError } = await supabase.from("stores").update({ mp_pix_enabled: mpEnabled, mp_pix_auto_finalize: mpAutoFinalize, pdv_pix_animation_enabled: pixAnimation }).eq("id", store.id);
    setMpBusy(null);
    setMpMsg(
      saveError
        ? { ok: false, text: "Não deu pra salvar: " + saveError.message }
        : { ok: true, text: mpEnabled ? "Salvo. O botão do Mercado Pago já aparece no PDV (recarregue a tela do PDV)." : "Salvo. Pix automático desligado." },
    );
  }

  async function handleSaveIdle(e: FormEvent) {
    e.preventDefault();
    setIdleMsg(null);
    const minutes = Math.round(Number(idleMinutes.replace(",", ".")));
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 30) {
      setIdleMsg({ ok: false, text: "Coloque um tempo entre 1 e 30 minutos." });
      return;
    }
    setSavingIdle(true);
    const { error: saveError } = await getSupabase()
      .from("stores")
      .update({ pdv_idle_enabled: idleEnabled, pdv_idle_minutes: minutes, pdv_idle_style: idleStyle })
      .eq("id", store.id);
    setSavingIdle(false);
    if (saveError) {
      setIdleMsg({ ok: false, text: "Não deu pra salvar: " + saveError.message });
      return;
    }
    setIdleMinutes(String(minutes));
    setIdleMsg({ ok: true, text: "Salvo. Recarregue a tela do PDV pra valer." });
  }

  async function handleRemoveMpToken() {
    if (!window.confirm("Apagar o token do Mercado Pago? O Pix automático será desligado.")) return;
    setMpBusy("apagar");
    const { error: rpcError } = await getSupabase().rpc("set_mp_access_token", { p_store_id: store.id, p_token: null });
    setMpBusy(null);
    if (rpcError) {
      setMpMsg({ ok: false, text: rpcError.message });
      return;
    }
    setMpTokenSet(false);
    setMpEnabled(false);
    setMpMsg({ ok: true, text: "Token apagado." });
  }

  async function testMpConnection() {
    setMpMsg(null);
    setMpBusy("testar");
    try {
      const { data: sessionData } = await getSupabase().auth.getSession();
      const res = await fetch("/api/pix/configurar", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionData.session?.access_token ?? ""}` },
        body: JSON.stringify({ store_id: store.id }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      setMpMsg({ ok: !!json.ok, text: json.message || json.error || "Sem resposta." });
    } catch {
      setMpMsg({ ok: false, text: "Não deu pra falar com o servidor agora." });
    } finally {
      setMpBusy(null);
    }
  }

  async function handleSavePix(e: FormEvent) {
    e.preventDefault();
    setSavingPix(true);
    await getSupabase()
      .from("stores")
      .update({
        pix_key_1: pixKey1.trim() || null,
        pix_key_1_label: pixKey1Label.trim() || null,
        pix_key_2: pixKey2.trim() || null,
        pix_key_2_label: pixKey2Label.trim() || null,
        pix_receiver_name: pixReceiverName.trim() || null,
        pix_city: pixCity.trim() || null,
      })
      .eq("id", store.id);
    setSavingPix(false);
    setPixSaved(true);
    setTimeout(() => setPixSaved(false), 2000);
  }

  const accountantUrl =
    accountantToken && typeof window !== "undefined"
      ? `${window.location.origin}/contador/${accountantToken}`
      : "";

  async function copyAccountantLink() {
    if (!accountantUrl) return;
    await navigator.clipboard.writeText(accountantUrl);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2000);
  }

  async function regenerateAccountantLink() {
    if (!confirm("Gerar um novo link? O link antigo para de funcionar na hora.")) return;
    setRegeneratingToken(true);
    const { data, error: regenError } = await getSupabase().rpc("regenerate_accountant_token", {
      p_store_id: store.id,
    });
    setRegeneratingToken(false);
    if (!regenError && typeof data === "string") setAccountantToken(data);
  }

  async function handleSaveStore(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSavingStore(true);
    setStoreSaved(false);
    const { error: updateError } = await getSupabase()
      .from("stores")
      .update({
        name: name.trim(),
        whatsapp: whatsapp.trim() || null,
        cnpj: cnpj.trim() || null,
        brand_color: brandColor,
        accent_color: accentColor,
        logo_url: logoUrl.trim() || null,
      })
      .eq("id", store.id);
    setSavingStore(false);
    if (!updateError) {
      setStoreSaved(true);
      setTimeout(() => window.location.reload(), 600);
    }
  }

  function handleTestPrint() {
    const html = buildReceiptHtml({
      storeName: name || store.name,
      whatsapp: whatsapp || null,
      cnpj: cnpj || null,
      paperMm: paperWidth,
      items: [
        { name: "Produto de teste", qtyLabel: "2", lineTotal: 15 },
        { name: "Outro produto", qtyLabel: "1", lineTotal: 8.5 },
      ],
      total: 23.5,
      paymentLines: ["Pagamento: Dinheiro"],
      troco: 6.5,
    });
    printHtml(html);
  }

  async function handleSavePaper(e: FormEvent) {
    e.preventDefault();
    setSavingPaper(true);
    setPaperSaved(false);
    const { error: updateError } = await getSupabase()
      .from("stores")
      .update({ receipt_paper_mm: paperWidth })
      .eq("id", store.id);
    setSavingPaper(false);
    if (!updateError) {
      setPaperSaved(true);
      setTimeout(() => window.location.reload(), 600);
    }
  }

  function toggleDay(day: number) {
    setOpenDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  }

  async function handleSaveHours(e: FormEvent) {
    e.preventDefault();
    setSavingHours(true);
    setHoursSaved(false);
    const { error: updateError } = await getSupabase()
      .from("stores")
      .update({
        business_hours_enabled: hoursEnabled,
        opens_at: opensAt,
        closes_at: closesAt,
        open_days: openDays,
        manually_closed: manuallyClosed,
      })
      .eq("id", store.id);
    setSavingHours(false);
    if (!updateError) {
      setHoursSaved(true);
      setTimeout(() => setHoursSaved(false), 2500);
    }
  }

  async function handleSaveHideOutOfStock(e: FormEvent) {
    e.preventDefault();
    setSavingHideOutOfStock(true);
    setHideOutOfStockSaved(false);
    const { error: updateError } = await getSupabase()
      .from("stores")
      .update({ hide_out_of_stock: hideOutOfStock })
      .eq("id", store.id);
    setSavingHideOutOfStock(false);
    if (!updateError) {
      setHideOutOfStockSaved(true);
      setTimeout(() => setHideOutOfStockSaved(false), 2500);
    }
  }

  async function handleSaveLoyalty(e: FormEvent) {
    e.preventDefault();
    const percent = Number(cashbackPercent.replace(",", ".")) || 0;
    const bonus = Number(referralBonus.replace(",", ".")) || 0;
    const silver = Number(silverThreshold.replace(",", ".")) || 0;
    const gold = Number(goldThreshold.replace(",", ".")) || 0;
    if (percent < 0 || percent > 100 || bonus < 0 || silver < 0 || gold < 0) return;
    setSavingLoyalty(true);
    await getSupabase()
      .from("stores")
      .update({
        cashback_percent: percent,
        referral_bonus: bonus,
        loyalty_silver_threshold: silver,
        loyalty_gold_threshold: gold,
      })
      .eq("id", store.id);
    setSavingLoyalty(false);
    setLoyaltySaved(true);
    setTimeout(() => setLoyaltySaved(false), 2500);
  }

  async function handleSaveInterest(e: FormEvent) {
    e.preventDefault();
    const value = Number(interestPercent.replace(",", ".")) || 0;
    if (value < 0) return;
    setSavingInterest(true);
    await getSupabase().from("stores").update({ credit_interest_percent: value }).eq("id", store.id);
    setSavingInterest(false);
    setInterestSaved(true);
    setTimeout(() => setInterestSaved(false), 2500);
  }

  async function handleSaveCardInterest(enabled: boolean, percentText: string) {
    const percent = Number(percentText.replace(",", ".")) || 0;
    if (percent < 0) return;
    setSavingCardInterest(true);
    await getSupabase()
      .from("stores")
      .update({ card_installment_interest_enabled: enabled, card_installment_interest_percent: percent })
      .eq("id", store.id);
    setSavingCardInterest(false);
    setCardInterestSaved(true);
    setTimeout(() => setCardInterestSaved(false), 2500);
  }

  async function handleSaveFees(e: FormEvent) {
    e.preventDefault();
    const pix = Number(feePixPercent.replace(",", ".")) || 0;
    const card = Number(feeCardPercent.replace(",", ".")) || 0;
    const boleto = Number(feeBoletoFixed.replace(",", ".")) || 0;
    if (pix < 0 || card < 0 || boleto < 0) return;
    setSavingFees(true);
    await getSupabase()
      .from("stores")
      .update({ fee_pix_percent: pix, fee_card_percent: card, fee_boleto_fixed: boleto })
      .eq("id", store.id);
    setSavingFees(false);
    setFeesSaved(true);
    setTimeout(() => setFeesSaved(false), 2500);
  }

  async function handleSaveGoal(e: FormEvent) {
    e.preventDefault();
    const value = Number(salesGoal.replace(",", ".")) || 0;
    if (value < 0) return;
    setSavingGoal(true);
    await getSupabase().from("stores").update({ sales_goal: value }).eq("id", store.id);
    setSavingGoal(false);
    setGoalSaved(true);
    setTimeout(() => setGoalSaved(false), 2500);
  }

  async function handleSaveAlerts(e: FormEvent) {
    e.preventDefault();
    setSavingAlerts(true);
    setAlertsSaved(false);
    const { error: updateError } = await getSupabase()
      .from("stores")
      .update({
        alert_low_stock_enabled: alertLowStock,
        alert_stalled_order_enabled: alertStalledOrder,
        alert_delivery_delay_enabled: alertDeliveryDelay,
        alert_goal_reached_enabled: alertGoalReached,
        weekly_summary_enabled: weeklySummary,
        complaint_notification_enabled: alertNewComplaint,
        bad_review_notification_enabled: alertBadReview,
      })
      .eq("id", store.id);
    setSavingAlerts(false);
    if (!updateError) {
      setAlertsSaved(true);
      setTimeout(() => setAlertsSaved(false), 2000);
    }
  }

  async function handleDelete() {
    if (!canDelete || deleting) return;
    setDeleting(true);
    setError(null);

    const {
      data: { session },
    } = await getSupabase().auth.getSession();

    if (!session) {
      setError("Sua sessão expirou. Recarregue a página e entre de novo.");
      setDeleting(false);
      return;
    }

    const result = await deleteMyAccount(session.access_token);

    if (result.error) {
      setError(result.error);
      setDeleting(false);
      return;
    }

    await getSupabase().auth.signOut();
    router.push("/");
    router.refresh();
  }

  if (pinChecking) {
    return <p className="text-sm text-slate-500">Carregando…</p>;
  }

  if (pinSet && !unlocked) {
    return (
      <div className="mx-auto max-w-xs pt-12 text-center">
        <p className="text-3xl">🔒</p>
        <h1 className="mt-2 text-lg font-bold text-slate-900 dark:text-slate-50">Configurações trancada</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Peça o PIN de 4 dígitos pra quem administra a loja.
        </p>
        <form onSubmit={handleUnlock} className="mt-4 space-y-2">
          <input
            value={pinInput}
            onChange={(e) => {
              setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4));
              setPinError(null);
            }}
            inputMode="numeric"
            maxLength={4}
            autoFocus
            placeholder="••••"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-center text-2xl tracking-[0.5em] text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
          />
          {pinError && <p className="text-sm text-red-600">{pinError}</p>}
          <button
            type="submit"
            disabled={pinInput.length !== 4 || checkingUnlock}
            className="w-full rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {checkingUnlock ? "Conferindo…" : "Entrar"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="max-w-lg">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50">⚙️ Configurações</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
        Tudo que você pode ajustar manualmente na sua loja, num lugar só.
      </p>

      <form
        onSubmit={handleSaveStore}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Dados da loja
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">/{store.slug}</p>
        <div className="mt-3 space-y-2">
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">Nome da loja</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">WhatsApp da loja</label>
            <input
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="(11) 91234-5678"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">CNPJ (opcional)</label>
            <input
              value={cnpj}
              onChange={(e) => setCnpj(e.target.value)}
              placeholder="00.000.000/0001-00"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
              Aparece no cupom impresso do PDV, junto com nome e WhatsApp.
            </p>
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">
              Cor da loja (identidade)
            </label>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
              Usada no cabeçalho da vitrine — o texto em cima se ajusta sozinho pra ficar legível.
            </p>
            <div className="mt-1 flex items-center gap-3">
              <input
                type="color"
                value={brandColor}
                onChange={(e) => setBrandColor(e.target.value)}
                className="h-10 w-14 cursor-pointer rounded-lg border border-slate-300 bg-white p-1 dark:border-slate-700 dark:bg-slate-900"
              />
              <span
                className="rounded-lg px-3 py-1.5 text-sm font-semibold"
                style={{ backgroundColor: brandColor, color: previewTextColor(brandColor) }}
              >
                Prévia
              </span>
            </div>
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">
              Cor de destaque
            </label>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
              Usada nos botões de ação da vitrine (adicionar ao carrinho, finalizar pedido) e também
              no seu painel de trabalho (Dashboard, Clientes e o resto conforme forem sendo
              atualizados) — uma cor só pra tudo. Vale a pena escolher uma cor que contraste com a
              de cima.
            </p>
            <div className="mt-1 flex items-center gap-3">
              <input
                type="color"
                value={accentColor}
                onChange={(e) => setAccentColor(e.target.value)}
                className="h-10 w-14 cursor-pointer rounded-lg border border-slate-300 bg-white p-1 dark:border-slate-700 dark:bg-slate-900"
              />
              <span
                className="rounded-lg px-3 py-1.5 text-sm font-semibold"
                style={{ backgroundColor: accentColor, color: previewTextColor(accentColor) }}
              >
                Adicionar
              </span>
            </div>
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">Logo da loja</label>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
              Aparece no menu do painel e no topo do PDV. Fundo transparente (PNG) é mantido — não
              vira uma caixa preta.
            </p>
            <div className="mt-1.5 flex items-center gap-3">
              {logoUrl ? (
                <img src={logoUrl} alt="Logo da loja" className="h-14 w-14 rounded-lg border border-slate-300 object-contain p-1 dark:border-slate-700" />
              ) : (
                <div className="flex h-14 w-14 items-center justify-center rounded-lg border border-dashed border-slate-300 text-[10px] text-slate-400 dark:border-slate-700">
                  sem logo
                </div>
              )}
              <div className="flex-1">
                <PhotoField
                  storeId={store.id}
                  value={logoUrl}
                  onChange={setLogoUrl}
                  uploadPrefix="logo"
                  promptSeed={`Logo simples e limpa da loja ${name || "mercado"}`}
                  format="png"
                />
              </div>
            </div>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingStore || !name.trim()}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingStore ? "Salvando…" : "Salvar"}
          </button>
          {storeSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          🔒 Segurança
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Trava essa tela de Configurações com um PIN de 4 dígitos. Vale pra qualquer um que abrir
          essa tela nesse login — útil quando alguém vai cobrir a loja usando a sua própria conta:
          a pessoa mexe em tudo normalmente (PDV, Pedidos etc.), mas pra entrar aqui em
          Configurações precisa saber o PIN.
        </p>
        {pinSet ? (
          <div className="mt-3 flex items-center gap-3">
            <span className="rounded-lg bg-green-100 px-3 py-1.5 text-sm font-medium text-green-700 dark:bg-green-900/40 dark:text-green-400">
              Trava ativada
            </span>
            <button
              type="button"
              onClick={handleRemovePin}
              disabled={savingPin}
              className="text-sm font-medium text-red-600 hover:underline disabled:opacity-60 dark:text-red-400"
            >
              Desativar
            </button>
          </div>
        ) : null}
        <form onSubmit={handleSavePin} className="mt-3 flex items-center gap-2">
          <input
            value={newPin}
            onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            maxLength={4}
            placeholder="0000"
            className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-center text-lg tracking-widest text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
          />
          <button
            type="submit"
            disabled={savingPin || newPin.length !== 4}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            {savingPin ? "Salvando…" : pinSet ? "Trocar PIN" : "Ativar trava"}
          </button>
          {pinSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </form>
      </div>

      <form
        onSubmit={handleSavePaper}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          🖨️ Impressão do cupom (PDV)
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Largura da bobina da sua impressora térmica. Errado aqui faz o cupom sair torto ou
          desperdiçar papel.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {PAPER_WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setPaperWidth(w)}
              className={`rounded-lg border px-4 py-2 text-sm font-medium ${
                paperWidth === w
                  ? "border-blue-900 bg-blue-900 text-amber-300 dark:border-blue-700 dark:bg-blue-800"
                  : "border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-300"
              }`}
            >
              {w}mm
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={savingPaper}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingPaper ? "Salvando…" : "Salvar"}
          </button>
          <button
            type="button"
            onClick={handleTestPrint}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 dark:border-slate-700 dark:text-slate-300"
          >
            🖨️ Testar impressão
          </button>
          {paperSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/30 dark:text-amber-400">
          Se o teste sair certinho aqui mas na hora da venda continuar imprimindo a bobina toda: o
          problema é a configuração da impressora no Windows, não desse site. Vá em{" "}
          <strong>Painel de Controle → Dispositivos e Impressoras</strong>, clique com o botão direito
          na sua impressora térmica → <strong>Preferências de impressão</strong>, e troque o tamanho do
          papel de &quot;A4&quot; ou &quot;Carta&quot; pra uma opção de bobina/recibo (geralmente chamada
          &quot;Roll paper&quot; ou o tamanho exato em mm). O navegador só consegue pedir o tamanho —
          quem decide de verdade é essa configuração do Windows.
        </p>
      </form>

      <form
        onSubmit={handleSavePix}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          💠 QR Code Pix (PDV)
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Cadastre até 2 chaves Pix suas pra gerar o QR code na hora da venda no balcão, sem pedir
          CPF do cliente e sem passar por processador de pagamento nenhum — o caixa confirma o
          recebimento direto no banco antes de finalizar a venda.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Chave Pix — Conta 1</label>
            <input
              value={pixKey1}
              onChange={(e) => setPixKey1(e.target.value)}
              placeholder="CPF, e-mail, telefone ou chave aleatória"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Nome curto — Conta 1</label>
            <input
              value={pixKey1Label}
              onChange={(e) => setPixKey1Label(e.target.value)}
              placeholder="Ex: Pessoal Caixa"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Chave Pix — Conta 2 (opcional)</label>
            <input
              value={pixKey2}
              onChange={(e) => setPixKey2(e.target.value)}
              placeholder="CPF, e-mail, telefone ou chave aleatória"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Nome curto — Conta 2</label>
            <input
              value={pixKey2Label}
              onChange={(e) => setPixKey2Label(e.target.value)}
              placeholder="Ex: Empresa CNPJ"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Nome do recebedor</label>
            <input
              value={pixReceiverName}
              onChange={(e) => setPixReceiverName(e.target.value)}
              placeholder="Aparece pro cliente no banco dele"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Cidade</label>
            <input
              value={pixCity}
              onChange={(e) => setPixCity(e.target.value)}
              placeholder="Ex: Heliópolis"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingPix}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingPix ? "Salvando…" : "Salvar"}
          </button>
          {pixSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <form
        onSubmit={handleSaveMp}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          ⚡ Pix automático (Mercado Pago)
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Cada venda em Pix gera um QR próprio pelo Mercado Pago e o PDV mostra &quot;Pix recebido&quot; sozinho, sem o
          caixa precisar olhar o app do banco. O dinheiro cai na sua conta do Mercado Pago, e o Mercado Pago
          cobra uma taxa por Pix recebido (confira a tabela no app deles). O QR manual continua disponível pra
          cliente de confiança e não tem taxa.
        </p>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={mpEnabled} onChange={(e) => setMpEnabled(e.target.checked)} />
          Ligar o Pix automático no PDV
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={mpAutoFinalize} onChange={(e) => setMpAutoFinalize(e.target.checked)} />
          Finalizar a venda sozinho quando o Pix for confirmado
        </label>
        <label className="mt-2 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={pixAnimation} onChange={(e) => setPixAnimation(e.target.checked)} />
          Mostrar a animação &quot;Pix recebido&quot; (Pix 1 quando o pagamento chega; Pix 2 quando você finaliza a venda)
        </label>
        <div className="mt-3">
          <label className="block text-xs text-slate-500 dark:text-slate-400">
            Access Token de produção do Mercado Pago {mpTokenSet && <span className="text-green-600">· já salvo</span>}
          </label>
          <input
            type="password"
            value={mpToken}
            onChange={(e) => setMpToken(e.target.value)}
            placeholder={mpTokenSet ? "Deixe em branco pra manter o token salvo" : "Cole aqui o token (começa com APP_USR-)"}
            autoComplete="off"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            O token fica guardado num cofre do servidor e não dá pra ver de novo depois de salvo.
          </p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={mpBusy !== null}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {mpBusy === "salvar" ? "Salvando…" : "Salvar"}
          </button>
          <button
            type="button"
            onClick={testMpConnection}
            disabled={mpBusy !== null || !mpTokenSet}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
          >
            {mpBusy === "testar" ? "Testando…" : "Testar conexão"}
          </button>
          {mpTokenSet && (
            <button
              type="button"
              onClick={handleRemoveMpToken}
              disabled={mpBusy !== null}
              className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-60 dark:border-red-900 dark:text-red-400"
            >
              Apagar token
            </button>
          )}
        </div>
        {mpMsg && <p className={`mt-2 text-sm ${mpMsg.ok ? "text-green-600" : "text-red-600"}`}>{mpMsg.text}</p>}
      </form>

      <form
        onSubmit={handleSaveIdle}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          ✨ Tela de descanso do PDV
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Quando o caixa fica parado (sem mexer no mouse nem no teclado), aparece o nome do mercado com animações. Qualquer
          toque ou tecla volta pro caixa. Ela nunca aparece com venda em andamento, Pix esperando pagamento ou janela aberta.
        </p>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input type="checkbox" checked={idleEnabled} onChange={(e) => setIdleEnabled(e.target.checked)} />
          Ligar a tela de descanso
        </label>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Aparecer depois de (minutos parado)</label>
            <input
              value={idleMinutes}
              onChange={(e) => setIdleMinutes(e.target.value)}
              inputMode="numeric"
              className="mt-1 w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Estilo</label>
            <select
              value={idleStyle}
              onChange={(e) => setIdleStyle(e.target.value as "a" | "b" | "c" | "todos")}
              className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="todos">Alternar entre os 3</option>
              <option value="a">Rede de pontos</option>
              <option value="b">Radar</option>
              <option value="c">Grade neon</option>
            </select>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={savingIdle}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingIdle ? "Salvando…" : "Salvar"}
          </button>
          {idleMsg && <span className={`text-sm ${idleMsg.ok ? "text-green-600" : "text-red-600"}`}>{idleMsg.text}</span>}
        </div>
      </form>

      <PdvThemeEditor />

      <form
        onSubmit={handleSaveHours}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Horário de funcionamento
        </h2>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={hoursEnabled}
            onChange={(e) => setHoursEnabled(e.target.checked)}
          />
          Avisar cliente quando a loja estiver fechada
        </label>

        {hoursEnabled && (
          <div className="mt-3 space-y-3">
            <div className="flex items-center gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400">Abre</label>
                <input
                  type="time"
                  value={opensAt}
                  onChange={(e) => setOpensAt(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400">Fecha</label>
                <input
                  type="time"
                  value={closesAt}
                  onChange={(e) => setClosesAt(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400">Dias abertos</label>
              <div className="mt-1 flex flex-wrap gap-1">
                {WEEKDAYS.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => toggleDay(d.value)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                      openDays.includes(d.value)
                        ? "border-blue-900 bg-blue-900 text-amber-300 dark:border-blue-700 dark:bg-blue-800"
                        : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-400"
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={manuallyClosed}
                onChange={(e) => setManuallyClosed(e.target.checked)}
              />
              Fechar a loja agora (feriado, imprevisto) — ignora o horário acima
            </label>
          </div>
        )}

        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingHours}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingHours ? "Salvando…" : "Salvar horário"}
          </button>
          {hoursSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <form
        onSubmit={handleSaveHideOutOfStock}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Catálogo</h2>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={hideOutOfStock}
            onChange={(e) => setHideOutOfStock(e.target.checked)}
          />
          Esconder da vitrine produto sem estoque (em vez de mostrar &quot;esgotado&quot;)
        </label>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingHideOutOfStock}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingHideOutOfStock ? "Salvando…" : "Salvar"}
          </button>
          {hideOutOfStockSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <form
        onSubmit={handleSaveLoyalty}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Cashback, indicação e fidelidade
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">Cashback (%)</label>
            <input
              value={cashbackPercent}
              onChange={(e) => setCashbackPercent(e.target.value)}
              placeholder="0"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">Bônus por indicação (R$)</label>
            <input
              value={referralBonus}
              onChange={(e) => setReferralBonus(e.target.value)}
              placeholder="0"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">Nível Prata a partir de (R$)</label>
            <input
              value={silverThreshold}
              onChange={(e) => setSilverThreshold(e.target.value)}
              placeholder="0 = desativado"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-600 dark:text-slate-400">Nível Ouro a partir de (R$)</label>
            <input
              value={goldThreshold}
              onChange={(e) => setGoldThreshold(e.target.value)}
              placeholder="0 = desativado"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
        </div>
        <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
          Extrato de saldo e clientes por nível continuam em Cashback.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingLoyalty}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingLoyalty ? "Salvando…" : "Salvar"}
          </button>
          {loyaltySaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <form
        onSubmit={handleSaveInterest}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Juros do crediário (%)
        </h2>
        <input
          value={interestPercent}
          onChange={(e) => setInterestPercent(e.target.value)}
          placeholder="0"
          inputMode="decimal"
          className="mt-2 w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
        />
        <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
          Lista de clientes fiado continua em Fiado.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingInterest}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingInterest ? "Salvando…" : "Salvar"}
          </button>
          {interestSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Juros no parcelamento do cartão
            </h2>
            <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
              Hoje o cliente parcela sem juros. Se ligar, cada parcela extra soma esse % ao total.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCardInterestEnabled((prev) => {
                handleSaveCardInterest(!prev, cardInterestPercent);
                return !prev;
              });
            }}
            className={`relative h-6 w-11 shrink-0 rounded-full transition ${cardInterestEnabled ? "bg-blue-900 dark:bg-blue-700" : "bg-slate-300 dark:bg-slate-700"}`}
          >
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${cardInterestEnabled ? "left-5" : "left-0.5"}`} />
          </button>
        </div>
        {cardInterestEnabled && (
          <div className="mt-3 flex items-center gap-2">
            <input
              value={cardInterestPercent}
              onChange={(e) => setCardInterestPercent(e.target.value)}
              onBlur={() => handleSaveCardInterest(cardInterestEnabled, cardInterestPercent)}
              placeholder="0"
              inputMode="decimal"
              className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
            <span className="text-sm text-slate-500 dark:text-slate-400">% por parcela extra</span>
            {savingCardInterest && <span className="text-xs text-slate-400">salvando…</span>}
            {cardInterestSaved && <span className="text-sm text-green-600">Salvo!</span>}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSaveFees}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Taxas da maquininha/gateway
        </h2>
        <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">
          Não afeta o valor cobrado do cliente. A taxa do Pix (%) é descontada do lucro do painel sobre os Pix recebidos pelo Pix 1 (Mercado Pago). Os outros campos são só pra você acompanhar.
        </p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Pix (%)</label>
            <input
              value={feePixPercent}
              onChange={(e) => setFeePixPercent(e.target.value)}
              placeholder="0"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Cartão (%)</label>
            <input
              value={feeCardPercent}
              onChange={(e) => setFeeCardPercent(e.target.value)}
              placeholder="0"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 dark:text-slate-400">Boleto (R$ fixo)</label>
            <input
              value={feeBoletoFixed}
              onChange={(e) => setFeeBoletoFixed(e.target.value)}
              placeholder="0"
              inputMode="decimal"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
            />
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingFees}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingFees ? "Salvando…" : "Salvar"}
          </button>
          {feesSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <form
        onSubmit={handleSaveGoal}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Meta de vendas do mês (R$)
        </h2>
        <input
          value={salesGoal}
          onChange={(e) => setSalesGoal(e.target.value)}
          placeholder="0 = desativado"
          inputMode="decimal"
          className="mt-2 w-40 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50"
        />
        <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
          A barra de progresso fica em Relatórios.
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingGoal}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingGoal ? "Salvando…" : "Salvar"}
          </button>
          {goalSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <form
        onSubmit={handleSaveAlerts}
        className="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Alertas automáticos
        </h2>
        <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
          Manda notificação push (mesmo com o painel fechado) quando alguma dessas situações acontecer. Precisa ter ativado as notificações push no navegador.
        </p>
        <div className="mt-3 space-y-2">
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={alertLowStock}
              onChange={(e) => setAlertLowStock(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Estoque baixo (produto chegou no limite cadastrado)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={alertStalledOrder}
              onChange={(e) => setAlertStalledOrder(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Pedido parado sem confirmar há mais de 20 minutos
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={alertDeliveryDelay}
              onChange={(e) => setAlertDeliveryDelay(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Entrega a caminho há mais de 45 minutos
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={alertGoalReached}
              onChange={(e) => setAlertGoalReached(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Meta de vendas do mês batida (defina a meta mais abaixo)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={alertNewComplaint}
              onChange={(e) => setAlertNewComplaint(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Nova reclamação de cliente
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={alertBadReview}
              onChange={(e) => setAlertBadReview(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Avaliação ruim (nota 1 ou 2 na loja)
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={weeklySummary}
              onChange={(e) => setWeeklySummary(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300"
            />
            Resumo da semana toda segunda de manhã
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="submit"
            disabled={savingAlerts}
            className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-60 dark:bg-blue-800"
          >
            {savingAlerts ? "Salvando…" : "Salvar"}
          </button>
          {alertsSaved && <span className="text-sm text-green-600">Salvo!</span>}
        </div>
      </form>

      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Link do contador
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Compartilhe esse link com seu contador — ele vê um resumo de vendas, despesas e fiado em
          aberto, sem conseguir editar nada e sem precisar da sua senha.
        </p>
        {accountantUrl && (
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              value={accountantUrl}
              onFocus={(e) => e.target.select()}
              className="w-full flex-1 truncate rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400"
            />
            <div className="flex shrink-0 gap-2">
              <button
                onClick={copyAccountantLink}
                className="rounded-lg bg-blue-900 px-3 py-2 text-xs font-semibold text-amber-300 dark:bg-blue-800"
              >
                {linkCopied ? "Copiado!" : "Copiar link"}
              </button>
              <button
                onClick={regenerateAccountantLink}
                disabled={regeneratingToken}
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 disabled:opacity-60 dark:border-slate-700 dark:text-slate-300"
              >
                {regeneratingToken ? "Gerando…" : "Gerar novo link"}
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 dark:border-red-900/50 dark:bg-red-950/30">
        <h2 className="font-semibold text-red-700 dark:text-red-400">Excluir minha conta e loja</h2>
        <p className="mt-1 text-sm text-red-700/80 dark:text-red-400/80">
          Isso apaga sua conta, sua loja, todos os produtos, pedidos, cupons, banners, kits e o
          histórico de fiado. Não tem como desfazer.
        </p>
        <label className="mt-3 block text-sm font-medium text-red-700 dark:text-red-400">
          Digite <span className="font-mono">{store.slug}</span> pra confirmar
        </label>
        <input
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-red-900/50 dark:bg-slate-900 dark:text-slate-50"
        />
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        <button
          onClick={handleDelete}
          disabled={!canDelete || deleting}
          className="mt-3 w-full rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {deleting ? "Excluindo…" : "Excluir minha conta permanentemente"}
        </button>
      </div>
    </div>
  );
}
