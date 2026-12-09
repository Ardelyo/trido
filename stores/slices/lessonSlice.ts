import type { StateCreator } from 'zustand';
import type { AppStore, LessonSlice } from './types';
import type { LessonPlan, LessonPhase } from '../../types';
import { findMatchingMindmapNode } from '../../utils/mindmapLayout';

export const createLessonSlice: StateCreator<AppStore, [], [], LessonSlice> = (set, get) => ({
  // ── Lesson Engine State ────────────────────────────────────────────────
  lessonPlan: null,
  activeMindmapNodes: [],

  startLesson: (subject, topic, gradeLevel) => {
    const plan: LessonPlan = {
      id: `lesson_${Date.now()}`,
      subject,
      topic,
      gradeLevel,
      phase: 'planning',
      plannedSteps: [],
      completedSteps: [],
      createdAt: Date.now()
    };
    set({ lessonPlan: plan });
  },

  advanceLessonPhase: () => {
    const { lessonPlan } = get();
    if (!lessonPlan) return;
    
    const phases: LessonPhase[] = ['planning', 'intro', 'core', 'practice', 'closing'];
    const currentIdx = phases.indexOf(lessonPlan.phase);
    const nextPhase = phases[currentIdx + 1] || 'closing';
    
    set({ 
      lessonPlan: { ...lessonPlan, phase: nextPhase }
    });
  },

  completeLessonStep: (stepId, objectIds) => {
    const { lessonPlan } = get();
    if (!lessonPlan) return;
    
    const updatedSteps = lessonPlan.plannedSteps.map(step =>
      step.id === stepId 
        ? { ...step, status: 'created' as const, canvasObjectIds: objectIds }
        : step
    );
    
    set({
      lessonPlan: {
        ...lessonPlan,
        plannedSteps: updatedSteps,
        completedSteps: [...lessonPlan.completedSteps, stepId]
      }
    });
  },

  clearLesson: () => set({ 
    lessonPlan: null, 
    activeMindmapNodes: [] 
  }),

  // Mindmap node registry
  registerMindmapNode: (node) => set((state) => {
    const updatedNodes = [
      // Replace if same text exists
      ...state.activeMindmapNodes.filter(n => n.text !== node.text),
      node
    ];
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = {
        ...newPages[state.currentPageIndex],
        mindmapNodes: updatedNodes
      };
    }
    return { activeMindmapNodes: updatedNodes, pages: newPages };
  }),

  renameMindmapNode: (oldText, newText) => set((state) => {
    const oldKey = (oldText || '').toLowerCase().trim();
    const nextText = (newText || '').trim();
    if (!oldKey || !nextText) return {};
    const target = state.activeMindmapNodes.find(n => n.text.toLowerCase().trim() === oldKey);
    if (!target) return {};
    const prevName = target.text;
    const updatedNodes = state.activeMindmapNodes
      // drop any other node already using the new name (replace-by-text semantics) except the renamed one
      .filter(n => n === target || n.text.toLowerCase().trim() !== nextText.toLowerCase())
      .map(n => {
        if (n === target) return { ...n, text: nextText };
        if (n.parentNodeText && n.parentNodeText.toLowerCase().trim() === prevName.toLowerCase().trim()) {
          return { ...n, parentNodeText: nextText };
        }
        return n;
      });
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = { ...newPages[state.currentPageIndex], mindmapNodes: updatedNodes };
    }
    return { activeMindmapNodes: updatedNodes, pages: newPages };
  }),

  clearMindmapNodes: () => set((state) => {
    const newPages = [...state.pages];
    if (newPages[state.currentPageIndex]) {
      newPages[state.currentPageIndex] = {
        ...newPages[state.currentPageIndex],
        mindmapNodes: []
      };
    }
    return { activeMindmapNodes: [], pages: newPages };
  }),

  getMindmapNodeByText: (text) => {
    const { activeMindmapNodes } = get();
    return findMatchingMindmapNode(text, activeMindmapNodes);
  },
});
