"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "../../../../components/ui/use-toast";
import { CHALLENGES } from "@/lib/challenges";
import { Contact, Download, ImagePlus, Loader2, Share2, Trash2, User, UserRound } from "lucide-react";

/**
 * "بطاقة المشارك" — a shareable card rendered in the browser on top of a base
 * artwork. Three designs share one form: بطاقة الجناح (public/booth-card, shown
 * first — the IDWS conference booth card; web copies of the public/card03 artwork, which is gitignored), المعسكر الحضوري (public/card02) and
 * المعسكر الرقمي (public/card). Nothing is uploaded or stored: the photo, name,
 * team and track live in this page only, and the PNG is built with a canvas
 * and downloaded/shared from the device.
 *
 * Geometry below is measured on each base card in its own pixel space and
 * scaled to the canvas size at draw time. The camp/digital cards share one
 * layout (8000×4500: white circle, track pill, name/team under the circle);
 * the booth card (7119×4458) has a rounded photo frame, a team pill and the
 * booth number box.
 */
/** Radius of the white circle as drawn in the artwork (the clip below sits just inside it). */
const ARTWORK_CIRCLE_R = 940;

interface Silhouette {
  src: string;
  /**
   * The circle this figure was cut with, in the image's own pixels. When set,
   * the figure is placed so that circle lands exactly on the card's circle
   * (the designer's placement). Without it, the older 80%-width fit is used.
   */
  arc?: { cx: number; cy: number; r: number };
}

interface CardDesign {
  id: "booth" | "camp" | "digital";
  label: string;
  base: string;
  male: Silhouette;
  female: Silhouette;
  fileTag: string;
  /** Artwork pixel size — the coordinate space of the geometry constants below. */
  width: number;
  height: number;
  /** "circle": photo circle + track pill (camp/digital). "booth": rounded photo frame, team pill, booth number (card03). */
  layout: "circle" | "booth";
}

const CARDS: CardDesign[] = [
  {
    id: "booth",
    label: "الجناح",
    base: "/booth-card/basecard.png",
    // silhouettes are cut to the photo frame's own proportions (1262×1557 vs 1261×1571)
    male: { src: "/booth-card/male.png" },
    female: { src: "/booth-card/female.png" },
    fileTag: "booth",
    width: 7119,
    height: 4458,
    layout: "booth",
  },
  {
    id: "camp",
    label: "المعسكر الحضوري",
    base: "/card02/basecard.png",
    // arcs measured on the images' alpha edge
    male: { src: "/card02/male.png", arc: { cx: 1057, cy: 1053, r: 943 } },
    female: { src: "/card/female.png", arc: { cx: 1189, cy: 1083, r: 943 } },
    fileTag: "camp",
    width: 8000,
    height: 4500,
    layout: "circle",
  },
  {
    id: "digital",
    label: "المعسكر الرقمي",
    base: "/card/basecard.png",
    male: { src: "/card/male.png" },
    female: { src: "/card/female.png" },
    fileTag: "digital",
    width: 8000,
    height: 4500,
    layout: "circle",
  },
];
type CardId = CardDesign["id"];
type CardAssets = { base: HTMLImageElement; male: HTMLImageElement; female: HTMLImageElement };
/** Output size: half of the artwork — 4000×2250 is plenty for social media. */
const SCALE = 0.5;

// ---- circle layout (camp / digital, 8000×4500) ----
const CIRCLE = { cx: 1499, cy: 2067, r: 925 };
const PILL = { cx: 4698, cy: 1233, maxWidth: 2150 }; // pill body: x 3506–5891, y 1102–1364
const NAME = { cx: 1498, baseline: 3340, maxWidth: 2400, size: 260 }; // a bit lower/smaller than the sample: breathing room under the circle
const TEAM = { cx: 1498, baseline: 3560, maxWidth: 2400, size: 170, color: "#58A8D8" };
const FONT = '"IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif';

// ---- booth layout (بطاقة الجناح, public/booth-card, 7119×4458) — measured on basecard.png ----
/** White rounded frame on the left panel that holds the photo. */
const BOOTH_PHOTO = { x: 946, y: 1260, w: 1261, h: 1571, r: 108 };
/** Participant name: white, centred under the frame. */
const BOOTH_NAME = { cx: 1576, baseline: 3145, maxWidth: 1180, size: 150 };
/** Light-blue pill under the name (x 946–2207, y 3337–3628): team name in navy. */
const BOOTH_TEAM = { cx: 1576, cy: 3482, maxWidth: 1100, size: 140, color: "#000C44" };
/** The cyan-framed box on the right panel ("رقم الجناح"): two digits, cyan. */
const BOOTH_NUMBER = { cx: 5372, cy: 2868, size: 450, color: "#00FFE8" };

/** Rounded-rectangle path (roundRect is still missing from the es5 lib typings). */
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Final-phase teams are stored as "7 - اسم الفريق" (see final team numbers).
 * The number is the booth number on بطاقة الجناح ("07"), and the card shows the
 * bare name. Any other team name is used as-is, with no booth number.
 */
function splitTeamNumber(raw: string): { number: string; name: string } {
  const m = raw.trim().match(/^(\d{1,3})\s*[-–—]\s*(.+)$/);
  if (!m) return { number: "", name: raw.trim() };
  return { number: m[1].padStart(2, "0"), name: m[2].trim() };
}

type Track = (typeof CHALLENGES)[number];
type Avatar = "male" | "female";

interface Me {
  fullName?: string;
  gender?: string;
  team?: { id: string; teamName: string; hackathonTrack?: string | null } | null;
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`تعذر تحميل الصورة: ${src}`));
    img.src = src;
  });

/** Largest font size (≤ max) at which `text` fits in `maxWidth`. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, max: number, maxWidth: number, min = 60): number {
  let size = max;
  while (size > min) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 6;
  }
  return size;
}

export default function ParticipantCardPage() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loading, setLoading] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [name, setName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [boothNumber, setBoothNumber] = useState("");
  const [track, setTrack] = useState<Track | "">("");
  const [avatar, setAvatar] = useState<Avatar>("male");
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [photoName, setPhotoName] = useState<string | null>(null);
  const [cardId, setCardId] = useState<CardId>(CARDS[0].id);
  const design = CARDS.find((c) => c.id === cardId) ?? CARDS[0];
  // images per design, loaded the first time that design is shown
  const assets = useRef<Partial<Record<CardId, CardAssets>>>({});
  const [loadedIds, setLoadedIds] = useState<CardId[]>([]);
  const cardReady = loadedIds.includes(cardId);

  const loadDesign = useCallback(async (d: CardDesign) => {
    if (assets.current[d.id]) return;
    const [base, male, female] = await Promise.all([loadImage(d.base), loadImage(d.male.src), loadImage(d.female.src)]);
    assets.current[d.id] = { base, male, female };
    setLoadedIds((ids) => (ids.includes(d.id) ? ids : [...ids, d.id]));
  }, []);

  // ---- prefill from the participant profile --------------------------------
  useEffect(() => {
    (async () => {
      try {
        const [meRes] = await Promise.all([
          fetch("/api/participant/me", { credentials: "include" }),
          loadDesign(CARDS[0]),
        ]);
        if (meRes.ok) {
          const me: Me = await meRes.json();
          setName((me.fullName && me.fullName !== "غير متوفر" ? me.fullName : "") || "");
          const team = splitTeamNumber(me.team?.teamName || "");
          setTeamName(team.name);
          setBoothNumber(team.number);
          const t = me.team?.hackathonTrack;
          if (t && (CHALLENGES as readonly string[]).includes(t)) setTrack(t as Track);
          setAvatar(/أنثى|انثى|female/i.test(me.gender || "") ? "female" : "male");
        }
        // Make sure the card font is in memory before the first draw.
        await Promise.all([700, 600].map((w) => document.fonts.load(`${w} 100px "IBM Plex Sans Arabic"`)));
      } catch (e) {
        toast({ title: "خطأ", description: e instanceof Error ? e.message : "تعذر تحميل بيانات البطاقة", variant: "destructive" });
      } finally {
        setLoading(false);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // the other design's images load when its tab is first opened
  useEffect(() => {
    if (loading || cardReady) return;
    loadDesign(design).catch((e) =>
      toast({ title: "خطأ", description: e instanceof Error ? e.message : "تعذر تحميل البطاقة", variant: "destructive" })
    );
  }, [loading, cardReady, design, loadDesign]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- draw ------------------------------------------------------------------
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const a = assets.current[design.id];
    if (!canvas || !a) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = design.width * SCALE;
    canvas.height = design.height * SCALE;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0); // draw in base-card coordinates
    ctx.drawImage(a.base, 0, 0, design.width, design.height);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.direction = "rtl";

    if (design.layout === "booth") {
      // ---- بطاقة الجناح ----
      const f = BOOTH_PHOTO;
      ctx.save();
      roundedRect(ctx, f.x, f.y, f.w, f.h, f.r);
      ctx.clip();
      if (photo) {
        // cover-fit, centred in the frame
        const s = Math.max(f.w / photo.width, f.h / photo.height);
        const w = photo.width * s, h = photo.height * s;
        ctx.drawImage(photo, f.x + (f.w - w) / 2, f.y + (f.h - h) / 2, w, h);
      } else {
        // silhouette fills the frame with the shoulders on its bottom edge
        const img = avatar === "female" ? a.female : a.male;
        const s = Math.max(f.w / img.width, f.h / img.height);
        const w = img.width * s, h = img.height * s;
        ctx.drawImage(img, f.x + (f.w - w) / 2, f.y + f.h - h, w, h);
      }
      ctx.restore();

      const boothName = name.trim();
      if (boothName) {
        const size = fitFont(ctx, boothName, 700, BOOTH_NAME.size, BOOTH_NAME.maxWidth);
        ctx.font = `700 ${size}px ${FONT}`;
        ctx.fillStyle = "#ffffff";
        ctx.fillText(boothName, BOOTH_NAME.cx, BOOTH_NAME.baseline);
      }

      const boothTeam = teamName.trim();
      if (boothTeam) {
        const size = fitFont(ctx, boothTeam, 700, BOOTH_TEAM.size, BOOTH_TEAM.maxWidth);
        ctx.font = `700 ${size}px ${FONT}`;
        ctx.fillStyle = BOOTH_TEAM.color;
        ctx.fillText(boothTeam, BOOTH_TEAM.cx, BOOTH_TEAM.cy + size * 0.22); // optically centred in the pill
      }

      if (boothNumber) {
        ctx.direction = "ltr";
        ctx.font = `700 ${BOOTH_NUMBER.size}px ${FONT}`;
        ctx.fillStyle = BOOTH_NUMBER.color;
        ctx.fillText(boothNumber, BOOTH_NUMBER.cx, BOOTH_NUMBER.cy + BOOTH_NUMBER.size * 0.35); // digits centred in the box
      }
      return;
    }

    // ---- circle layout ----
    // Photo / default avatar, clipped to the white circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(CIRCLE.cx, CIRCLE.cy, CIRCLE.r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    const d = CIRCLE.r * 2;
    if (photo) {
      // cover-fit, centred
      const s = Math.max(d / photo.width, d / photo.height);
      const w = photo.width * s, h = photo.height * s;
      ctx.drawImage(photo, CIRCLE.cx - w / 2, CIRCLE.cy - h / 2, w, h);
    } else {
      const sil = avatar === "female" ? design.female : design.male;
      const img = avatar === "female" ? a.female : a.male;
      if (sil.arc) {
        // the figure's cut circle lands exactly on the card's circle
        const s = ARTWORK_CIRCLE_R / sil.arc.r;
        ctx.drawImage(img, CIRCLE.cx - sil.arc.cx * s, CIRCLE.cy - sil.arc.cy * s, img.width * s, img.height * s);
      } else {
        // silhouette: ~80% of the circle width, sitting on the circle's bottom edge
        const w = d * 0.8, h = (img.height / img.width) * w;
        ctx.drawImage(img, CIRCLE.cx - w / 2, CIRCLE.cy + CIRCLE.r - h, w, h);
      }
    }
    ctx.restore();

    // Track — inside the gradient pill
    const trackText = track ? `مسار | ${track}` : "";
    if (trackText) {
      const size = fitFont(ctx, trackText, 700, 190, PILL.maxWidth);
      ctx.font = `700 ${size}px ${FONT}`;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(trackText, PILL.cx, PILL.cy + size * 0.36);
    }

    // Full name — white, under the circle
    const nameText = name.trim();
    if (nameText) {
      const size = fitFont(ctx, nameText, 700, NAME.size, NAME.maxWidth);
      ctx.font = `700 ${size}px ${FONT}`;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(nameText, NAME.cx, NAME.baseline);
    }

    // Team name — light blue, under the name
    const teamText = teamName.trim();
    if (teamText) {
      const size = fitFont(ctx, teamText, 600, TEAM.size, TEAM.maxWidth);
      ctx.font = `600 ${size}px ${FONT}`;
      ctx.fillStyle = TEAM.color;
      ctx.fillText(teamText, TEAM.cx, TEAM.baseline);
    }
  }, [name, teamName, boothNumber, track, avatar, photo, design]);

  useEffect(() => { if (!loading && cardReady) draw(); }, [loading, cardReady, draw]);

  // ---- photo pick --------------------------------------------------------------
  const onPickPhoto = async (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast({ title: "ملف غير مقبول", description: "الرجاء اختيار صورة (JPG أو PNG)", variant: "destructive" }); return; }
    if (file.size > 15 * 1024 * 1024) { toast({ title: "ملف كبير", description: "حجم الصورة يجب أن يكون أقل من 15 ميجابايت", variant: "destructive" }); return; }
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      setPhoto(img);
      setPhotoName(file.name);
    } catch {
      toast({ title: "خطأ", description: "تعذر قراءة الصورة", variant: "destructive" });
    }
  };

  // ---- export --------------------------------------------------------------------
  const toBlob = () =>
    new Promise<Blob>((resolve, reject) => {
      const c = canvasRef.current;
      if (!c) return reject(new Error("no canvas"));
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob failed"))), "image/png");
    });
  const fileName = () => `miyahthon-card-${design.fileTag}-${(name.trim() || "participant").replace(/[\\/:*?"<>|]+/g, "").slice(0, 40)}.png`;

  const download = async () => {
    try {
      setRendering(true);
      draw();
      const blob = await toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fileName(); a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) {
      toast({ title: "خطأ", description: e instanceof Error ? e.message : "تعذر إنشاء الصورة", variant: "destructive" });
    } finally {
      setRendering(false);
    }
  };

  const share = async () => {
    try {
      draw();
      const blob = await toBlob();
      const file = new File([blob], fileName(), { type: "image/png" });
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], title: "بطاقة المشارك — مياهثون", text: "#سفير_مياهثون" });
      } else {
        await download();
      }
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") toast({ title: "خطأ", description: "تعذرت المشاركة، تم تنزيل الصورة بدلاً من ذلك", variant: "destructive" });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[300px] gap-2 text-muted-foreground" dir="rtl">
        <Loader2 className="h-5 w-5 animate-spin" /> جاري تحضير البطاقة...
      </div>
    );
  }

  return (
    <div className="p-2 sm:p-4 space-y-6" dir="rtl">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-blue-800 flex items-center gap-2">
          <Contact className="h-7 w-7" /> أنا مشارك
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          صمّم بطاقتك وشاركها على وسائل التواصل بوسم <span className="font-semibold">#سفير_مياهثون</span>
        </p>
      </div>

      {/* design picker — the newest card first; the form below is shared by all designs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="اختر البطاقة">
        {CARDS.map((c) => (
          <Button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={cardId === c.id}
            variant={cardId === c.id ? "default" : "outline"}
            className={cardId === c.id ? "bg-blue-600 hover:bg-blue-700" : ""}
            onClick={() => setCardId(c.id)}
          >
            بطاقة {c.label}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Form */}
        <Card className="border-0 shadow-sm lg:order-2">
          <CardHeader className="pb-3"><CardTitle className="text-lg">بيانات البطاقة</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="card-name">الاسم الكامل (بالعربية)</Label>
              <Input id="card-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="الاسم كما تريد ظهوره على البطاقة" maxLength={60} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="card-team">اسم الفريق</Label>
              <Input id="card-team" value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="اسم فريقك" maxLength={60} />
            </div>
            {design.layout === "booth" ? (
              <div className="space-y-1">
                <Label htmlFor="card-booth">رقم الجناح</Label>
                <Input id="card-booth" value={boothNumber} readOnly dir="ltr" className="bg-muted font-mono text-lg tracking-widest" />
                <p className="text-xs text-muted-foreground">
                  {boothNumber ? "يُؤخذ تلقائياً من رقم فريقك في المرحلة النهائية." : "لم يُحدَّد رقم جناح لفريقك بعد."}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <Label>المسار</Label>
                <Select value={track} onValueChange={(v) => setTrack(v as Track)}>
                  <SelectTrigger><SelectValue placeholder="اختر المسار..." /></SelectTrigger>
                  <SelectContent dir="rtl" className="text-right">
                    {CHALLENGES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="card-photo">صورتك (اختياري)</Label>
              <div className="flex items-center gap-2">
                <Input id="card-photo" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => onPickPhoto(e.target.files?.[0] || null)} className="flex-1" />
                {photo && (
                  <Button type="button" variant="ghost" size="icon" title="إزالة الصورة" onClick={() => { setPhoto(null); setPhotoName(null); const el = document.getElementById("card-photo") as HTMLInputElement | null; if (el) el.value = ""; }}>
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                )}
              </div>
              {photoName && <p className="text-xs text-muted-foreground">الصورة المختارة: {photoName}</p>}
              {!photo && (
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">الصورة الافتراضية</Label>
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant={avatar === "male" ? "default" : "outline"} onClick={() => setAvatar("male")} className="gap-1"><User className="h-4 w-4" /> ذكر</Button>
                    <Button type="button" size="sm" variant={avatar === "female" ? "default" : "outline"} onClick={() => setAvatar("female")} className="gap-1"><UserRound className="h-4 w-4" /> أنثى</Button>
                  </div>
                </div>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <Button onClick={download} disabled={rendering || !cardReady} className="flex-1 gap-2 bg-blue-600 hover:bg-blue-700">
                {rendering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} تحميل البطاقة (PNG)
              </Button>
              <Button onClick={share} disabled={!cardReady} variant="outline" className="flex-1 gap-2"><Share2 className="h-4 w-4" /> مشاركة</Button>
            </div>
          </CardContent>
        </Card>

        {/* Preview */}
        <Card className="border-0 shadow-sm lg:col-span-2 lg:order-1 overflow-hidden">
          <CardHeader className="pb-3"><CardTitle className="text-lg flex items-center gap-2"><ImagePlus className="h-5 w-5 text-blue-600" /> معاينة بطاقة {design.label}</CardTitle></CardHeader>
          <CardContent>
            <div className="relative rounded-lg overflow-hidden shadow-md bg-[#0a1a5c]">
              <canvas ref={canvasRef} className="w-full h-auto block" aria-label={`معاينة بطاقة ${design.label}`} />
              {!cardReady && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-[#0a1a5c]/80 text-white text-sm">
                  <Loader2 className="h-5 w-5 animate-spin" /> جاري تحميل البطاقة...
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
