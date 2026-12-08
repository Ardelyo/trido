import React from 'react';
import { FloatingToolContainer } from './FloatingToolContainer';
import { TimerTool } from './TimerTool';
import { CalculatorTool } from './CalculatorTool';
import { NotesTool } from './NotesTool';
import { QuizTool } from './QuizTool';
import { UnitConverterTool } from './UnitConverterTool';
import { PeriodicTableTool } from './PeriodicTableTool';
import { AttendanceTool } from './AttendanceTool';
import { TodoListTool } from './TodoListTool';
import { BoardSettingsTool } from './BoardSettingsTool';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store';
import { Clock, PencilRuler, FileText, HelpCircle, Activity, Network, Users, CheckSquare, Settings } from 'lucide-react';

// Module-level constant: an inline `config={{...}}` is a new object every render and used to reset the timer.
const FLOATING_TIMER_CONFIG = { mode: 'TIMER', seconds: 300 };

export const ToolOverlay: React.FC = () => {
  // Shallow-compared slice: only the open flags (and stable toggle fns) re-render the overlay, not
  // cursor movement / logs / viewport changes.
  const {
    isTimerOpen, toggleTimer,
    isCalculatorOpen, toggleCalculator,
    isNotesOpen, toggleNotes,
    isQuizOpen, toggleQuiz,
    isUnitConverterOpen, toggleUnitConverter,
    isPeriodicTableOpen, togglePeriodicTable,
    isAttendanceOpen, toggleAttendance,
    isTodoListOpen, toggleTodoList,
    isBoardSettingsOpen, toggleBoardSettings
  } = useStore(useShallow((s) => ({
    isTimerOpen: s.isTimerOpen, toggleTimer: s.toggleTimer,
    isCalculatorOpen: s.isCalculatorOpen, toggleCalculator: s.toggleCalculator,
    isNotesOpen: s.isNotesOpen, toggleNotes: s.toggleNotes,
    isQuizOpen: s.isQuizOpen, toggleQuiz: s.toggleQuiz,
    isUnitConverterOpen: s.isUnitConverterOpen, toggleUnitConverter: s.toggleUnitConverter,
    isPeriodicTableOpen: s.isPeriodicTableOpen, togglePeriodicTable: s.togglePeriodicTable,
    isAttendanceOpen: s.isAttendanceOpen, toggleAttendance: s.toggleAttendance,
    isTodoListOpen: s.isTodoListOpen, toggleTodoList: s.toggleTodoList,
    isBoardSettingsOpen: s.isBoardSettingsOpen, toggleBoardSettings: s.toggleBoardSettings,
  })));

  return (
    <React.Fragment>
      <FloatingToolContainer 
        title="Timer & Waktu" 
        isOpen={isTimerOpen} 
        onClose={toggleTimer} 
        icon={Clock}
        defaultPosition={{ x: 100, y: 100 }}
        height={400}
      >
        <TimerTool config={FLOATING_TIMER_CONFIG} />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Kalkulator" 
        isOpen={isCalculatorOpen} 
        onClose={toggleCalculator} 
        icon={PencilRuler}
        defaultPosition={{ x: 450, y: 100 }}
        width={320}
        height={430}
      >
        <CalculatorTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Catatan" 
        isOpen={isNotesOpen} 
        onClose={toggleNotes} 
        icon={FileText}
        defaultPosition={{ x: 120, y: 300 }}
        width={380}
        height={420}
      >
        <NotesTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Kuis Hub" 
        isOpen={isQuizOpen} 
        onClose={toggleQuiz} 
        icon={HelpCircle}
        defaultPosition={{ x: 480, y: 120 }}
        width={380}
        height={480}
      >
        <QuizTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Konversi Satuan" 
        isOpen={isUnitConverterOpen} 
        onClose={toggleUnitConverter} 
        icon={Activity}
        defaultPosition={{ x: 150, y: 150 }}
        width={320}
        height={380}
      >
        <UnitConverterTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Tabel Periodik" 
        isOpen={isPeriodicTableOpen} 
        onClose={togglePeriodicTable} 
        icon={Network}
        defaultPosition={{ x: 200, y: 200 }}
        width={420}
        height={320}
      >
        <PeriodicTableTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Pencatat Kehadiran" 
        isOpen={isAttendanceOpen} 
        onClose={toggleAttendance} 
        icon={Users}
        defaultPosition={{ x: 250, y: 100 }}
        width={360}
        height={460}
      >
        <AttendanceTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Daftar Tugas" 
        isOpen={isTodoListOpen} 
        onClose={toggleTodoList} 
        icon={CheckSquare}
        defaultPosition={{ x: 300, y: 200 }}
        width={340}
        height={420}
      >
        <TodoListTool />
      </FloatingToolContainer>

      <FloatingToolContainer 
        title="Pengaturan Papan" 
        isOpen={isBoardSettingsOpen} 
        onClose={toggleBoardSettings} 
        icon={Settings}
        defaultPosition={{ x: 350, y: 50 }}
        width={340}
        height={400}
      >
        <BoardSettingsTool />
      </FloatingToolContainer>

    </React.Fragment>
  );
};
