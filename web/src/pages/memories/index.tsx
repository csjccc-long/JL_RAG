import { BrainLogo } from "@/components/brain-logo";
import { EmptyCardType } from "@/components/empty/constant";
import { EmptyAppCard } from "@/components/empty/empty";
import ListFilterBar from "@/components/list-filter-bar";
import { Button } from "@/components/ui/button";
import { RAGFlowPagination } from "@/components/ui/ragflow-pagination";
import { useTranslate } from "@/hooks/common-hooks";
import { useGoToPreviousPageOnEmpty } from "@/hooks/logic-hooks";
import { useNavigatePage } from "@/hooks/logic-hooks/navigate-hooks";
import { requestMemoryHelixTransition } from "@/layouts/components/transition-bridges";
import { Routes } from "@/routes";
import { pick } from "lodash";
import { BrainCircuit, Check, Copy, Plus, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";
import { UIEvent, WheelEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import { AddOrEditModal } from "./add-or-edit-modal";
import { assignMemoryRegions } from "./brain-regions";
import { defaultMemoryFields } from "./constants";
import {
  BrainViewConfig,
  DEFAULT_BRAIN_VIEW,
  GeometricBrainBackground,
  MEM_WINDOW_START_H_PCT,
  MEM_WINDOW_START_RADIUS_PX,
  MEM_WINDOW_START_W_PCT,
} from "./geometric-brain-background";
import { useFetchMemoryList, useRenameMemory, useSelectFilters } from "./hooks";
import { ICreateMemoryProps, IMemory } from "./interface";
import { MemoryCard } from "./memory-card";
import "./memory-page.css";

export default function MemoryList() {
  // const { data } = useFetchFlowList();
  const { t } = useTranslate("memories");
  const { t: tHindsight } = useTranslation();
  const navigate = useNavigate();
  const { navigateToMemory } = useNavigatePage();
  const [addOrEditType, setAddOrEditType] = useState<"add" | "edit">("add");
  const [hoveredMemoryId, setHoveredMemoryId] = useState<string | null>(null);
  const [enteringMemoryId, setEnteringMemoryId] = useState<string | null>(null);
  const [windowExpanded, setWindowExpanded] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  });
  const enterTimerRef = useRef<number>();
  const stageRef = useRef<HTMLElement | null>(null);
  const backdropFrameRef = useRef<HTMLDivElement | null>(null);
  const backdropMediaRef = useRef<HTMLDivElement | null>(null);
  const expandStartedRef = useRef(false);
  // const [isEdit, setIsEdit] = useState(false);
  const {
    data: list,
    isLoading,
    pagination,
    searchString,
    handleInputChange,
    setPagination,
    refetch: refetchList,
    filterValue,
    handleFilterSubmit,
  } = useFetchMemoryList();

  const {
    openCreateModal,
    showMemoryRenameModal,
    hideMemoryModal,
    memoryRenameLoading,
    onMemoryRenameOk,
    initialMemory,
  } = useRenameMemory();

  const onMemoryConfirm = (data: ICreateMemoryProps) => {
    onMemoryRenameOk(data, () => {
      refetchList();
    });
  };
  const openCreateModalFun = useCallback(() => {
    // setIsEdit(false);
    setAddOrEditType("add");
    showMemoryRenameModal(defaultMemoryFields as unknown as IMemory);
  }, [showMemoryRenameModal]);
  const handlePageChange = useCallback(
    (page: number, pageSize?: number) => {
      setPagination({ page, pageSize });
    },
    [setPagination],
  );
  useGoToPreviousPageOnEmpty(list?.data?.memory_list?.length, isLoading);

  const [searchUrl, setMemoryUrl] = useSearchParams();
  const { filters } = useSelectFilters();
  const isCreate = searchUrl.get("isCreate") === "true";
  const [scatterManual, setScatterManual] = useState(false);
  const [scrollScatter, setScrollScatter] = useState(0);
  const [viewPanelOpen, setViewPanelOpen] = useState(false);
  const [copiedView, setCopiedView] = useState(false);
  const [viewConfig, setViewConfig] = useState<BrainViewConfig>(() => ({
    ...DEFAULT_BRAIN_VIEW,
    lockView: false,
  }));

  const radToDeg = (rad: number) => Math.round((rad * 180) / Math.PI);
  const degToRad = (deg: number) => (deg * Math.PI) / 180;

  const handleCopyView = useCallback(() => {
    const text = `rotY: ${viewConfig.rotY.toFixed(2)} (${radToDeg(viewConfig.rotY)}°), rotX: ${viewConfig.rotX.toFixed(2)} (${radToDeg(viewConfig.rotX)}°), rotZ: ${viewConfig.rotZ.toFixed(2)} (${radToDeg(viewConfig.rotZ)}°), camZ: ${viewConfig.camZ.toFixed(2)}`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedView(true);
    window.setTimeout(() => setCopiedView(false), 1800);
  }, [viewConfig]);

  const memoryItems = useMemo(
    () => list?.data?.memory_list ?? [],
    [list?.data?.memory_list],
  );

  const { leftItems, rightItems, activeRegions } = useMemo(
    () => assignMemoryRegions(memoryItems),
    [memoryItems],
  );

  const activeRegionSlot = useMemo(() => {
    if (!hoveredMemoryId) return -1;
    return activeRegions.findIndex((r) => r.memoryId === hoveredMemoryId);
  }, [hoveredMemoryId, activeRegions]);

  useEffect(
    () => () => {
      if (enterTimerRef.current) window.clearTimeout(enterTimerRef.current);
    },
    [],
  );

  // 进入具体记忆时：触发 3D 大脑模型全部散开，随后衔接跨路由 3D 汇聚螺旋转场进入详情页
  const handleEnterMemory = useCallback(
    (id: string) => {
      if (enteringMemoryId) return;
      const reduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        navigateToMemory(id)();
        return;
      }
      setHoveredMemoryId(null);
      setEnteringMemoryId(id);

      const accentColor = activeRegions.find((r) => r.memoryId === id)?.region.color;
      enterTimerRef.current = window.setTimeout(() => {
        const rect = stageRef.current?.getBoundingClientRect();
        const started = requestMemoryHelixTransition({
          accentColor,
          stageRect: rect
            ? {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              }
            : undefined,
          commit: () => navigateToMemory(id)(),
        });
        if (!started) {
          enterTimerRef.current = window.setTimeout(() => {
            navigateToMemory(id)();
          }, 220);
        }
      }, 460);
    },
    [activeRegions, enteringMemoryId, navigateToMemory],
  );

  const isEntering = Boolean(enteringMemoryId);
  const scatterValue = isEntering ? 1 : scatterManual ? 1 : scrollScatter;

  const handleListScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    if (el.scrollHeight <= el.clientHeight + 8) return;
    const ratio = Math.min(1, Math.max(0, el.scrollTop / Math.min(maxScroll, 360)));
    setScrollScatter(ratio);
  }, []);

  const handleStageWheel = useCallback(
    (event: WheelEvent<HTMLElement>) => {
      // Allow wheel-scrolling on non-scrollable canvas to smoothly scatter / assemble the brain
      const target = event.target as HTMLElement | null;
      const scrollContainer = target?.closest("[data-memory-scroll]") as HTMLElement | null;
      if (
        scrollContainer &&
        scrollContainer.scrollHeight > scrollContainer.clientHeight + 8
      ) {
        return;
      }
      setScatterManual(false);
      setScrollScatter((prev) =>
        Math.min(1, Math.max(0, prev + event.deltaY * 0.0016)),
      );
    },
    [],
  );

  useEffect(() => {
    if (isCreate) {
      openCreateModalFun();
      searchUrl.delete("isCreate");
      setMemoryUrl(searchUrl);
    }
  }, [isCreate, openCreateModalFun, searchUrl, setMemoryUrl]);

  const toggleScatter = useCallback(() => {
    setScatterManual((prev) => {
      const next = !prev;
      if (!next) setScrollScatter(0);
      return next;
    });
  }, []);

  const isScattered = scatterValue > 0.5;

  const handleWindowExpandStart = useCallback(() => {
    setWindowExpanded(true);
  }, []);

  // FileManagerBoard-style ScrollExpand window expansion:
  // starts at the exact 42% × 58% (r=24px) center footprint when the 3D black card penetrates
  // the brain center and aligns facing the screen, then smoothly expands to 100% × 100% (r=20px)
  // with a 1.35 -> 1.0 counter-scale on the obsidian nebula backdrop.
  useEffect(() => {
    const frame = backdropFrameRef.current;
    const media = backdropMediaRef.current;
    if (!frame || !media) return;

    const START_W = MEM_WINDOW_START_W_PCT;
    const START_H = MEM_WINDOW_START_H_PCT;
    const START_R = MEM_WINDOW_START_RADIUS_PX;
    const END_R = 20;
    const MEDIA_ZOOM = 1.35;

    const clamp = (v: number, a: number, b: number) =>
      v < a ? a : v > b ? b : v;
    const smooth = (edge0: number, edge1: number, x: number) => {
      const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
      return t * t * (3 - 2 * t);
    };

    const applyExpand = (p: number, opacity: number) => {
      const e = smooth(0, 1, p);
      const w = START_W + (100 - START_W) * e;
      const h = START_H + (100 - START_H) * e;
      const ix = Math.max(0, (100 - w) / 2);
      const iy = Math.max(0, (100 - h) / 2);
      const r = START_R + (END_R - START_R) * e;
      frame.style.opacity = `${opacity}`;
      frame.style.clipPath =
        e >= 0.999
          ? "none"
          : `inset(${iy.toFixed(3)}% ${ix.toFixed(3)}% ${iy.toFixed(3)}% ${ix.toFixed(3)}% round ${r.toFixed(2)}px)`;
      media.style.transform = `scale(${(MEDIA_ZOOM + (1 - MEDIA_ZOOM) * e).toFixed(4)})`;
    };

    if (!windowExpanded) {
      expandStartedRef.current = false;
      applyExpand(0, 0);
      return;
    }

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      expandStartedRef.current = true;
      applyExpand(1, 1);
      return;
    }

    if (expandStartedRef.current) return;
    expandStartedRef.current = true;

    let rafId = 0;
    let current = 0;
    const startMs = performance.now();
    const EXPAND_DURATION_MS = 1050;

    // Immediately match the 3D black card at opacity=1 on frame 0 for a zero-flicker handoff
    applyExpand(0, 1);

    const tick = (nowMs: number) => {
      const target = clamp((nowMs - startMs) / EXPAND_DURATION_MS, 0, 1);
      const k = 1 - Math.exp(-1 / 6);
      current += (target - current) * k;
      if (target >= 1 && Math.abs(1 - current) < 0.001) {
        applyExpand(1, 1);
        return;
      }
      applyExpand(current, 1);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [windowExpanded]);

  return (
    <>
      <div className="mem-page-shell size-full min-w-0 flex flex-col overflow-hidden">
        <article
          ref={stageRef}
          className={
            isEntering
              ? "dark mem-stage mem-stage--entering size-full min-w-0 flex flex-col overflow-hidden"
              : "dark mem-stage size-full min-w-0 flex flex-col overflow-hidden"
          }
          data-intro={windowExpanded ? "expanded" : "card-approach"}
          data-testid="memory-list"
          onWheel={handleStageWheel}
        >
          {/* Obsidian window backdrop driven by FileManagerBoard's ScrollExpand RAF math */}
          <div
            ref={backdropFrameRef}
            className="mem-stage__backdrop"
            aria-hidden="true"
          >
            <div
              ref={backdropMediaRef}
              className="mem-stage__backdrop-media"
            />
          </div>

          <GeometricBrainBackground
            scatter={scatterValue}
            viewConfig={viewConfig}
            regions={activeRegions}
            activeRegionSlot={activeRegionSlot}
            bursting={isEntering}
            onWindowExpandStart={handleWindowExpandStart}
            className="z-[1]"
          />

        {list?.data?.memory_list?.length || searchString ? (
          <>
            <header className="mem-stage__header mb-4 min-w-0 px-5">
              <ListFilterBar
                icon={<BrainLogo className="size-[1.1em] shrink-0" />}
                title={t("memory")}
                onSearchChange={handleInputChange}
                searchString={searchString}
                filters={filters}
                onChange={handleFilterSubmit}
                value={filterValue}
              >
                <Button variant="outline" onClick={() => navigate(Routes.Hindsight)}>
                  <BrainCircuit className="size-[1em]" />
                  {tHindsight("hindsight.enterConsole")}
                </Button>
                <Button onClick={() => openCreateModalFun()}>
                  <Plus className="size-[1em]" />
                  {t("createMemory")}
                </Button>
              </ListFilterBar>
            </header>

            {memoryItems.length ? (
              <>
                <div className="mem-stage__split flex-1 min-h-0 px-5">
                  <div
                    data-memory-scroll
                    onScroll={handleListScroll}
                    className="mem-stage__wing mem-stage__wing--left"
                  >
                    {leftItems.map(({ item, assignment }) => (
                      <MemoryCard
                        key={item.id}
                        data={item}
                        region={assignment.region}
                        isFocused={hoveredMemoryId === item.id}
                        isDimmed={
                          hoveredMemoryId !== null && hoveredMemoryId !== item.id
                        }
                        onHoverChange={(hovered) =>
                          setHoveredMemoryId((prev) =>
                            hovered
                              ? item.id
                              : prev === item.id
                                ? null
                                : prev,
                          )
                        }
                        onEnterMemory={handleEnterMemory}
                        showMemoryRenameModal={() => {
                          setAddOrEditType("edit");
                          showMemoryRenameModal(item);
                        }}
                      />
                    ))}
                  </div>

                  {/* 中央留空，让 3D 几何大脑完整呈现并展示各记忆对应的高亮皮层分区 */}
                  <div className="mem-stage__center" aria-hidden="true" />

                  <div
                    data-memory-scroll
                    onScroll={handleListScroll}
                    className="mem-stage__wing mem-stage__wing--right"
                  >
                    {rightItems.map(({ item, assignment }) => (
                      <MemoryCard
                        key={item.id}
                        data={item}
                        region={assignment.region}
                        isFocused={hoveredMemoryId === item.id}
                        isDimmed={
                          hoveredMemoryId !== null && hoveredMemoryId !== item.id
                        }
                        onHoverChange={(hovered) =>
                          setHoveredMemoryId((prev) =>
                            hovered
                              ? item.id
                              : prev === item.id
                                ? null
                                : prev,
                          )
                        }
                        onEnterMemory={handleEnterMemory}
                        showMemoryRenameModal={() => {
                          setAddOrEditType("edit");
                          showMemoryRenameModal(item);
                        }}
                      />
                    ))}
                  </div>
                </div>

                <footer className="mem-stage__footer mt-4 px-5 pb-5">
                  <RAGFlowPagination
                    {...pick(pagination, "current", "pageSize")}
                    total={list?.data.total_count}
                    onChange={handlePageChange}
                  />
                </footer>
              </>
            ) : (
              <div className="mem-stage__content flex flex-1 items-center justify-center px-5">
                <EmptyAppCard
                  showIcon
                  size="large"
                  isSearch
                  type={EmptyCardType.Memory}
                  className="mem-stage__empty"
                  onClick={() => openCreateModalFun()}
                />
              </div>
            )}
          </>
        ) : (
          <>
            <header className="mem-stage__header mb-4 flex min-w-0 items-center justify-between px-5">
              <div className="flex items-center gap-2 text-2xl font-semibold text-white">
                <BrainLogo className="size-[1.1em] shrink-0" />
                <span>{t("memory")}</span>
              </div>
              <Button
                variant="outline"
                onClick={() => navigate(Routes.Hindsight)}
              >
                <BrainCircuit className="size-[1em]" />
                {tHindsight("hindsight.enterConsole")}
              </Button>
            </header>
            <div className="mem-stage__content mem-stage__content--solo flex flex-1 items-center justify-center px-5">
              <EmptyAppCard
                showIcon
                size="large"
                type={EmptyCardType.Memory}
                className="mem-stage__empty"
                onClick={() => openCreateModalFun()}
              />
            </div>
          </>
        )}

        {import.meta.env.DEV && (
          <>
            {viewPanelOpen ? (
              <aside
                className="mem-stage__tuner"
                onWheel={(e) => e.stopPropagation()}
              >
            <div className="mem-stage__tuner-head">
              <span className="mem-stage__tuner-title">
                <SlidersHorizontal className="size-3.5 text-amber-300" />
                视角调节器
              </span>
              <div className="mem-stage__tuner-actions">
                <button
                  type="button"
                  className="mem-stage__tuner-icon"
                  title="重置默认视角"
                  onClick={() =>
                    setViewConfig({ ...DEFAULT_BRAIN_VIEW, lockView: true })
                  }
                >
                  <RotateCcw className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="mem-stage__tuner-close"
                  onClick={() => setViewPanelOpen(false)}
                >
                  收起
                </button>
              </div>
            </div>

            <label className="mem-stage__tuner-row">
              <div className="mem-stage__tuner-label">
                <span>水平旋转 (Yaw / rotY)</span>
                <span className="tabular-nums">
                  {radToDeg(viewConfig.rotY)}° ({viewConfig.rotY.toFixed(2)})
                </span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={radToDeg(viewConfig.rotY)}
                onChange={(e) =>
                  setViewConfig((prev) => ({
                    ...prev,
                    rotY: degToRad(Number(e.target.value)),
                  }))
                }
              />
            </label>

            <label className="mem-stage__tuner-row">
              <div className="mem-stage__tuner-label">
                <span>垂直俯仰 (Pitch / rotX)</span>
                <span className="tabular-nums">
                  {radToDeg(viewConfig.rotX)}° ({viewConfig.rotX.toFixed(2)})
                </span>
              </div>
              <input
                type="range"
                min={-90}
                max={90}
                step={1}
                value={radToDeg(viewConfig.rotX)}
                onChange={(e) =>
                  setViewConfig((prev) => ({
                    ...prev,
                    rotX: degToRad(Number(e.target.value)),
                  }))
                }
              />
            </label>

            <label className="mem-stage__tuner-row">
              <div className="mem-stage__tuner-label">
                <span>平面滚转 (Roll / rotZ)</span>
                <span className="tabular-nums">
                  {radToDeg(viewConfig.rotZ)}° ({viewConfig.rotZ.toFixed(2)})
                </span>
              </div>
              <input
                type="range"
                min={-90}
                max={90}
                step={1}
                value={radToDeg(viewConfig.rotZ)}
                onChange={(e) =>
                  setViewConfig((prev) => ({
                    ...prev,
                    rotZ: degToRad(Number(e.target.value)),
                  }))
                }
              />
            </label>

            <label className="mem-stage__tuner-row">
              <div className="mem-stage__tuner-label">
                <span>镜头距离 (Zoom / camZ)</span>
                <span className="tabular-nums">{viewConfig.camZ.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={2.2}
                max={5.0}
                step={0.05}
                value={viewConfig.camZ}
                onChange={(e) =>
                  setViewConfig((prev) => ({
                    ...prev,
                    camZ: Number(e.target.value),
                  }))
                }
              />
            </label>

            <div className="mem-stage__tuner-foot">
              <label className="mem-stage__tuner-check">
                <input
                  type="checkbox"
                  checked={viewConfig.lockView}
                  onChange={(e) =>
                    setViewConfig((prev) => ({
                      ...prev,
                      lockView: e.target.checked,
                    }))
                  }
                />
                <span>锁定静止视角</span>
              </label>

              <button
                type="button"
                className="mem-stage__tuner-copy"
                onClick={handleCopyView}
              >
                {copiedView ? (
                  <>
                    <Check className="size-3.5 text-emerald-400" />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" />
                    复制参数
                  </>
                )}
              </button>
            </div>
          </aside>
        ) : (
          <button
            type="button"
            className="mem-stage__tuner-pill"
            onClick={() => setViewPanelOpen(true)}
          >
            <SlidersHorizontal className="size-3.5 text-amber-300" />
            <span>视角调节</span>
          </button>
        )}

            <button
              type="button"
              className="mem-stage__toggle"
              data-scattered={isScattered ? "true" : "false"}
              onClick={toggleScatter}
              title={isScattered ? "聚合几何大脑" : "散开几何碎片"}
            >
              <Sparkles className="size-3.5 text-amber-300" />
              <span>{isScattered ? "聚合大脑" : "散开碎片"}</span>
            </button>
          </>
        )}
        </article>
      </div>
      {/* {openCreateModal && (
        <RenameDialog
          hideModal={hideMemoryRenameModal}
          onOk={onMemoryRenameConfirm}
          initialName={initialMemoryName}
          loading={memoryRenameLoading}
          title={<HomeIcon name="memory" width={'24'} />}
        ></RenameDialog>
      )} */}
      {openCreateModal && (
        <AddOrEditModal
          initialMemory={initialMemory}
          isCreate={addOrEditType === "add"}
          open={openCreateModal}
          loading={memoryRenameLoading}
          onClose={hideMemoryModal}
          onSubmit={onMemoryConfirm}
        />
      )}
    </>
  );
}