"use client";

import {
  Bot,
  Brain,
  Code,
  Languages,
  GraduationCap,
  Shield,
  Sparkles,
  Zap,
  Flame,
  Crown,
  Gem,
  Key,
  Lock,
  Unlock,
  Eye,
  Search,
  Filter,
  Scissors,
  PenTool,
  Palette,
  Brush,
  Type,
  Terminal,
  Server,
  Database,
  Cloud,
  Globe,
  Mail,
  MessageSquare,
  BookOpen,
  Clipboard,
  FileCode,
  FolderCode,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  TestTube,
  Microscope,
  Atom,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Smartphone,
  Tablet,
  Watch,
  Headphones,
  Mic,
  Camera,
  Video,
  Music,
  Film,
  Image,
  Layers,
  Grid,
  Layout,
  Square,
  Circle,
  Triangle,
  Hexagon,
  Star,
  Heart,
  ThumbsUp,
  ThumbsDown,
  Flag,
  Tag,
  Bookmark,
  Pin,
  Anchor,
  Link,
  Link2,
  Unlink,
  Share,
  Share2,
  Download,
  Upload,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ArrowDownLeft,
  RefreshCw,
  RotateCcw,
  Minimize,
  Maximize,
  Expand,
  Move,
  ZoomIn,
  ZoomOut,
  Focus,
  Contrast,
  Sun,
  Moon,
  CloudSun,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Wind,
  Droplets,
  Flower,
  Leaf,
  Sprout,
  Apple,
  Coffee,
  Cake,
  Pizza,
  Cookie,
  IceCream,
  Candy,
  Gift,
  PartyPopper,
  Balloon,
  Ribbon,
  Award,
  Medal,
  Trophy,
  Diamond,
  Bolt,
  Radio,
  Wifi,
  Bluetooth,
  Usb,
  Printer,
  Phone,
  Laptop,
  Keyboard,
  Mouse,
  Gamepad,
  Joystick,
  File,
  FileText,
  FileImage,
  FileVideo,
  FileAudio,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  Archive,
  Trash,
  Trash2,
  Recycle,
  Undo,
  Redo,
  History,
  Clock,
  Timer,
  AlarmClock,
  Calendar,
  CalendarDays,
  CalendarRange,
  CalendarCheck,
  CalendarX,
  CalendarPlus,
  CalendarMinus,
  CalendarHeart,
  CalendarClock,
  CalendarSearch,
  CalendarSync,
  CalendarOff,
  Plus,
  Edit,
  Copy,
  Trash as TrashIcon,
  Check,
} from "lucide-react";
import { useState, useCallback, useMemo } from "react";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useNexaWorkspace } from "@/hooks/use-nexa-workspace";
import { AI_MODELS, getModelById, type VerifiedModelId } from "@/config/models";
import { cn } from "@/lib/utils";
import type { Persona, LucideIconName } from "@/types/persona";

export const LUCIDE_ICON_MAP: Record<LucideIconName, React.ComponentType<{ className?: string }>> = {
  Bot,
  Brain,
  Code,
  Languages,
  GraduationCap,
  Shield,
  Sparkles,
  Zap,
  Flame,
  Crown,
  Gem,
  Key,
  Lock,
  Unlock,
  Eye,
  Search,
  Filter,
  Scissors,
  PenTool,
  Palette,
  Brush,
  Type,
  Terminal,
  Server,
  Database,
  Cloud,
  Globe,
  Mail,
  MessageSquare,
  BookOpen,
  Clipboard,
  FileCode,
  FolderCode,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  TestTube,
  Microscope,
  Atom,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  Smartphone,
  Tablet,
  Watch,
  Headphones,
  Mic,
  Camera,
  Video,
  Music,
  Film,
  Image,
  Layers,
  Grid,
  Layout,
  Square,
  Circle,
  Triangle,
  Hexagon,
  Star,
  Heart,
  ThumbsUp,
  ThumbsDown,
  Flag,
  Tag,
  Bookmark,
  Pin,
  Anchor,
  Link,
  Link2,
  Unlink,
  Share,
  Share2,
  Download,
  Upload,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ArrowDownLeft,
  RefreshCw,
  RotateCcw,
  Minimize,
  Maximize,
  Expand,
  Move,
  ZoomIn,
  ZoomOut,
  Focus,
  Contrast,
  Sun,
  Moon,
  CloudSun,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Wind,
  Droplets,
  Flower,
  Leaf,
  Sprout,
  Apple,
  Coffee,
  Cake,
  Pizza,
  Cookie,
  IceCream,
  Candy,
  Gift,
  PartyPopper,
  Balloon,
  Ribbon,
  Award,
  Medal,
  Trophy,
  Diamond,
  Bolt,
  Radio,
  Wifi,
  Bluetooth,
  Usb,
  Printer,
  Phone,
  Laptop,
  Keyboard,
  Mouse,
  Gamepad,
  Joystick,
  File,
  FileText,
  FileImage,
  FileVideo,
  FileAudio,
  FileSpreadsheet,
  Folder,
  FolderOpen,
  Archive,
  Trash,
  Trash2,
  Recycle,
  Undo,
  Redo,
  History,
  Clock,
  Timer,
  AlarmClock,
  Calendar,
  CalendarDays,
  CalendarRange,
  CalendarCheck,
  CalendarX,
  CalendarPlus,
  CalendarMinus,
  CalendarHeart,
  CalendarClock,
  CalendarSearch,
  CalendarSync,
  CalendarOff,
};

const LUCIDE_ICON_ALLOWLIST: LucideIconName[] = Object.keys(LUCIDE_ICON_MAP) as LucideIconName[];

interface PersonaCardProps {
  persona: Persona;
  isActive: boolean;
  onActivate: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function PersonaCard({ persona, isActive, onActivate, onEdit, onDuplicate, onDelete }: PersonaCardProps) {
  const { t, dir } = useLocale();
  const IconComponent = LUCIDE_ICON_MAP[persona.icon as LucideIconName] ?? Bot;
  const isBuiltIn = persona.isBuiltIn;

  return (
    <div
      className={cn(
        "relative group bg-card border-border flex flex-col gap-3 rounded-xl border p-4 transition-colors",
        isActive && "border-primary/50 bg-primary/5 ring-1 ring-primary/20",
        isBuiltIn && "border-primary/20",
      )}
      dir={dir}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className={cn(
              "bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg",
              isBuiltIn && "bg-primary/20",
            )}
          >
            <IconComponent className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="truncate font-semibold text-foreground">{persona.name}</h3>
              {isBuiltIn && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-primary/10 text-primary uppercase">
                  {t.persona.builtIn}
                </span>
              )}
              {!isBuiltIn && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground uppercase">
                  {t.persona.custom}
                </span>
              )}
              {isActive && (
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-green-500/10 text-green-500 uppercase">
                  Active
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-sm text-muted-foreground">{persona.description}</p>
            {persona.preferredModelId && (
              <div className="mt-2 flex items-center gap-1.5">
                <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">
                  {t.persona.preferredModelBadge}
                </span>
                <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">
                  {getModelById(persona.preferredModelId).label}
                </span>
              </div>
            )}
          </div>
        </div>
        {isActive && (
          <Check className="text-primary size-5 shrink-0" aria-hidden="true" />
        )}
      </div>

      <div className="flex items-center justify-end gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
        {!isActive && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onActivate}
                  className="text-muted-foreground hover:text-foreground h-8 w-8"
                  aria-label={t.persona.activatedToast}
                >
                  <Check className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" align="center">
                {isActive ? t.persona.deactivatedToast : t.persona.activatedToast}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onEdit}
                disabled={isBuiltIn}
                className="text-muted-foreground hover:text-foreground h-8 w-8"
                aria-label={t.persona.editPersona}
              >
                <Edit className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" align="center">
              {t.persona.editPersona}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onDuplicate}
                className="text-muted-foreground hover:text-foreground h-8 w-8"
                aria-label={t.persona.duplicatePersona}
              >
                <Copy className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" align="center">
              {t.persona.duplicatePersona}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {!isBuiltIn && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onDelete}
                  className="text-muted-foreground hover:text-destructive h-8 w-8"
                  aria-label={t.persona.deletePersona}
                >
                  <TrashIcon className="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" align="center">
                {t.persona.deletePersona}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </div>
    </div>
  );
}

interface PersonaFormProps {
  initialData?: Partial<Persona>;
  onSubmit: (data: Omit<Persona, "id" | "createdAt" | "updatedAt" | "isBuiltIn">) => void;
  onCancel: () => void;
  isEditing?: boolean;
}

function PersonaForm({ initialData, onSubmit, onCancel, isEditing }: PersonaFormProps) {
  const { t, dir } = useLocale();
  const [name, setName] = useState(() => initialData?.name ?? "");
  const [description, setDescription] = useState(() => initialData?.description ?? "");
  const [icon, setIcon] = useState<LucideIconName>(() => (initialData?.icon as LucideIconName) ?? "Bot");
  const [systemPrompt, setSystemPrompt] = useState(() => initialData?.systemPrompt ?? "");
  const [preferredModelId, setPreferredModelId] = useState<VerifiedModelId | "">(
    () => initialData?.preferredModelId ?? ""
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  const validate = useCallback(() => {
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = t.persona.nameRequired;
    if (!systemPrompt.trim()) newErrors.systemPrompt = t.persona.systemPromptRequired;
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [name, systemPrompt, t.persona.nameRequired, t.persona.systemPromptRequired]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    onSubmit({
      name: name.trim(),
      description: description.trim(),
      icon,
      systemPrompt: systemPrompt.trim(),
      preferredModelId: preferredModelId || undefined,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4" dir={dir}>
      <div className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{t.persona.personaName}</div>
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t.persona.personaNamePlaceholder}
          maxLength={60}
          className={cn(errors.name && "border-destructive")}
          aria-invalid={!!errors.name}
          aria-describedby={errors.name ? "name-error" : undefined}
        />
        {errors.name && (
          <p id="name-error" className="text-destructive text-sm" role="alert">{errors.name}</p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{t.persona.personaDescription}</div>
        <Input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t.persona.personaDescriptionPlaceholder}
          maxLength={200}
        />
      </div>

      <div className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{t.persona.personaIcon}</div>
        <div className="bg-muted/50 border-border rounded-lg border p-2 max-h-64 overflow-y-auto">
          <div className="grid grid-cols-8 gap-1.5" role="radiogroup" aria-label={t.persona.personaIcon}>
            {LUCIDE_ICON_ALLOWLIST.map((iconName) => {
              const IconComponent = LUCIDE_ICON_MAP[iconName];
              const isSelected = icon === iconName;
              return (
                <button
                  key={iconName}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setIcon(iconName)}
                  className={cn(
                    "relative aspect-square rounded-lg border-2 flex items-center justify-center transition-colors",
                    isSelected
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-transparent hover:border-muted-foreground/30 text-muted-foreground",
                  )}
                >
                  <IconComponent className="size-5" aria-hidden="true" />
                  {isSelected && (
                    <Check className="absolute top-1 right-1 size-3.5 text-primary" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{t.persona.personaSystemPrompt}</div>
        <Textarea
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          placeholder={t.persona.personaSystemPromptPlaceholder}
          maxLength={8000}
          rows={6}
          className={cn(errors.systemPrompt && "border-destructive")}
          aria-invalid={!!errors.systemPrompt}
          aria-describedby={errors.systemPrompt ? "system-prompt-error" : "system-prompt-hint"}
        />
        {errors.systemPrompt && (
          <p id="system-prompt-error" className="text-destructive text-sm" role="alert">{errors.systemPrompt}</p>
        )}
        <p id="system-prompt-hint" className="text-muted-foreground text-xs">
          {t.persona.personaSystemPromptHint}
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{t.persona.personaPreferredModel}</div>
        <Select value={preferredModelId} onValueChange={(val: VerifiedModelId | "") => setPreferredModelId(val)}>
          <SelectTrigger>
            <SelectValue placeholder={t.persona.personaPreferredModel} />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="">
              {t.persona.personaPreferredModel}
            </SelectItem>
            {AI_MODELS.map((model) => (
              <SelectItem key={model.id} value={model.id}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">{t.persona.personaPreferredModelHint}</p>
      </div>

      <div className="flex justify-end gap-2 pt-4 border-t border-border">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t.persona.cancel}
        </Button>
        <Button type="submit">
          {isEditing ? t.persona.savePersona : t.persona.createPersona}
        </Button>
      </div>
    </form>
  );
}

export function PersonaStudio() {
  const { t } = useLocale();
  const {
    personas,
    activePersonaId,
    setActivePersona,
    createPersona,
    updatePersona,
    deletePersona,
    duplicatePersona,
    personaStudioOpen,
    closePersonaStudio,
  } = useNexaWorkspace();

  const [activeTab, setActiveTab] = useState<"browse" | "create" | "edit">("browse");
  const [editingPersona, setEditingPersona] = useState<Persona | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const builtInPersonas = useMemo(
    () => personas.filter((p) => p.isBuiltIn),
    [personas],
  );
  const customPersonas = useMemo(
    () => personas.filter((p) => !p.isBuiltIn),
    [personas],
  );

  const handleActivate = useCallback((id: string) => {
    setActivePersona(id);
  }, [setActivePersona]);

  const handleEdit = useCallback((persona: Persona) => {
    setEditingPersona(persona);
    setActiveTab("edit");
  }, []);

  const handleDuplicate = useCallback((id: string) => {
    duplicatePersona(id);
  }, [duplicatePersona]);

  const handleDelete = useCallback((id: string) => {
    const persona = personas.find((p) => p.id === id);
    if (persona?.isBuiltIn) return;
    setDeleteConfirmId(id);
  }, [personas]);

  const confirmDelete = useCallback(() => {
    if (deleteConfirmId) {
      deletePersona(deleteConfirmId);
      setDeleteConfirmId(null);
    }
  }, [deleteConfirmId, deletePersona]);

  const handleCreateNew = useCallback(() => {
    setEditingPersona(null);
    setActiveTab("create");
  }, []);

  const handleFormSubmit = useCallback(
    (data: Omit<Persona, "id" | "createdAt" | "updatedAt" | "isBuiltIn">) => {
      if (editingPersona) {
        updatePersona(editingPersona.id, data);
      } else {
        createPersona(data);
      }
      setActiveTab("browse");
      setEditingPersona(null);
    },
    [editingPersona, createPersona, updatePersona],
  );

  const handleCancel = useCallback(() => {
    setActiveTab("browse");
    setEditingPersona(null);
  }, []);

  if (!personaStudioOpen) return null;

  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;

  const DialogContentComponent = isMobile ? SheetContent : DialogContent;
  const DialogHeaderComponent = isMobile ? SheetHeader : DialogHeader;
  const DialogTitleComponent = isMobile ? SheetTitle : DialogTitle;
  const DialogDescriptionComponent = isMobile ? SheetDescription : DialogDescription;

  return (
    <>
    <Dialog open={personaStudioOpen} onOpenChange={(open) => !open && closePersonaStudio()}>
      <DialogContentComponent
        className={cn(
          "max-w-3xl max-h-[90vh] w-[95vw]",
          isMobile ? "h-[90vh] max-h-[90vh]" : "",
        )}
      >
        <DialogHeaderComponent className="pb-4 border-b border-border">
          <DialogTitleComponent className="text-lg font-semibold">{t.persona.studioTitle}</DialogTitleComponent>
          <DialogDescriptionComponent className="text-sm">{t.persona.studioDescription}</DialogDescriptionComponent>
        </DialogHeaderComponent>

        <div className="flex flex-col h-[calc(100%-80px)] overflow-hidden">
          <Tabs value={activeTab} onValueChange={(v: "browse" | "create" | "edit") => setActiveTab(v)} className="flex-1 flex flex-col">
            <TabsList className="grid w-full grid-cols-3 border-b border-border">
              <TabsTrigger value="browse">{t.persona.studioTitle}</TabsTrigger>
              <TabsTrigger value="create">{t.persona.createPersona}</TabsTrigger>
              <TabsTrigger value="edit">{t.persona.editPersona}</TabsTrigger>
            </TabsList>

            <TabsContent value="browse" className="flex-1 overflow-hidden flex flex-col pt-4">
              <div className="flex-1 overflow-y-auto space-y-4">
                {builtInPersonas.length > 0 && (
                  <section className="space-y-3" aria-label={t.persona.builtIn}>
                    <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide px-1">
                      {t.persona.builtIn}
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {builtInPersonas.map((persona) => (
                        <PersonaCard
                          key={persona.id}
                          persona={persona}
                          isActive={activePersonaId === persona.id}
                          onActivate={() => handleActivate(persona.id)}
                          onEdit={() => handleEdit(persona)}
                          onDuplicate={() => handleDuplicate(persona.id)}
                          onDelete={() => handleDelete(persona.id)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {customPersonas.length > 0 && (
                  <section className="space-y-3" aria-label={t.persona.custom}>
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                        {t.persona.custom}
                      </h3>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleCreateNew}
                        className="gap-1.5"
                      >
                        <Plus className="size-3.5" />
                        <span>{t.persona.createPersona}</span>
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {customPersonas.map((persona) => (
                        <PersonaCard
                          key={persona.id}
                          persona={persona}
                          isActive={activePersonaId === persona.id}
                          onActivate={() => handleActivate(persona.id)}
                          onEdit={() => handleEdit(persona)}
                          onDuplicate={() => handleDuplicate(persona.id)}
                          onDelete={() => handleDelete(persona.id)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {builtInPersonas.length === 0 && customPersonas.length === 0 && (
                  <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                    <Bot className="text-muted-foreground size-12" aria-hidden="true" />
                    <p className="text-muted-foreground text-sm">No personas found.</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleCreateNew}
                      className="mt-2 gap-1.5"
                    >
                      <Plus className="size-3.5" />
                      <span>{t.persona.createPersona}</span>
                    </Button>
                  </div>
                )}
              </div>
            </TabsContent>

            <TabsContent value="create" className="flex-1 overflow-hidden">
              <ScrollArea className="flex-1 p-4 pr-2">
                <PersonaForm
                  onSubmit={handleFormSubmit}
                  onCancel={handleCancel}
                  isEditing={false}
                />
              </ScrollArea>
            </TabsContent>

            <TabsContent value="edit" className="flex-1 overflow-hidden">
              {editingPersona ? (
                <ScrollArea className="flex-1 p-4 pr-2">
                  <PersonaForm
                    key={editingPersona.id}
                    initialData={editingPersona}
                    onSubmit={handleFormSubmit}
                    onCancel={handleCancel}
                    isEditing={true}
                  />
                </ScrollArea>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                  <Edit className="text-muted-foreground size-12" aria-hidden="true" />
                  <p className="text-muted-foreground text-sm">Select a persona to edit.</p>
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>
      </DialogContentComponent>
    </Dialog>

    <Dialog
      open={deleteConfirmId !== null}
      onOpenChange={(open) => !open && setDeleteConfirmId(null)}
    >
      <DialogContent className="w-[95vw] max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t.persona.deleteConfirmTitle}</DialogTitle>
          <DialogDescription>{t.persona.deleteConfirmDescription}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDeleteConfirmId(null)}>
            {t.persona.cancel}
          </Button>
          <Button type="button" variant="destructive" onClick={confirmDelete}>
            {t.persona.deletePersona}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}

export function PersonaStudioTrigger() {
  const { openPersonaStudio } = useNexaWorkspace();
  const { t } = useLocale();

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={openPersonaStudio}
            className="text-muted-foreground hover:text-foreground"
            aria-label={t.persona.studioTitle}
          >
            <Bot className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" align="center">
          {t.persona.studioTitle}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}