import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { computeAccessibleName } from 'dom-accessibility-api';
import { SidebarItem } from '../components/SidebarItem';
import { AiStatusBadge } from '../components/AiStatusBadge';
import { ToastContainer } from '../components/Toast';
import { SaveMenu } from '../components/SaveMenu';
import { DrawingToolbar } from '../components/DrawingToolbar';
import { ChatMessageItem } from '../components/ChatMessageItem';
import { AiResultBar } from '../components/AiResultBar';
import { FileUploadButton } from '../components/FileUploadButton';
import { AssistiveDock } from '../components/AssistiveDock';
import { ShareDialog } from '../components/ShareDialog';
import { QuickGuideModal } from '../components/QuickGuideModal';
import { LessonPlanner } from '../components/LessonPlanner';
import { TimerTool } from '../components/TimerTool';
import { CalculatorTool } from '../components/CalculatorTool';
import { ScoreboardTool } from '../components/ScoreboardTool';
import { SpinWheelTool } from '../components/SpinWheelTool';
import { TodoListTool } from '../components/TodoListTool';
import { FlashcardTool } from '../components/FlashcardTool';
import { UnitConverterTool } from '../components/UnitConverterTool';
import { DomOverlay } from '../components/DomOverlay';
import { AttendanceTool } from '../components/AttendanceTool';
import { NotesTool } from '../components/NotesTool';
import { QuizTool } from '../components/QuizTool';
import { MathGraphTool } from '../components/MathGraphTool';
import { BoardSettingsTool } from '../components/BoardSettingsTool';
import { PeriodicTableTool } from '../components/PeriodicTableTool';
import { Settings } from 'lucide-react';
import { toast } from '../utils/toast';
import { useStore } from '../store';

/**
 * Every control a screen-reader user can reach must have an accessible name (WCAG 4.1.2 / 2.5.3).
 * Uses the same name computation as Testing Library's `getByRole(..., { name })`.
 */
const CONTROLS = 'button, [role="button"], a[href], [role="tab"], [role="switch"], [role="radio"], [role="checkbox"], input:not([type="hidden"]), select, textarea, [role="slider"], [role="combobox"], [role="textbox"]';

const unnamedControls = (root: ParentNode = document.body): string[] =>
  Array.from(root.querySelectorAll<HTMLElement>(CONTROLS))
    .filter((el) => !el.closest('[aria-hidden="true"]') && !(el instanceof HTMLInputElement && el.type === 'file' && el.tabIndex < 0 && !el.getAttribute('aria-label') && false))
    .filter((el) => computeAccessibleName(el).trim() === '')
    .map((el) => `<${el.tagName.toLowerCase()} class="${(el.getAttribute('class') ?? '').slice(0, 60)}">`);

const expectAllNamed = (root?: ParentNode) => expect(unnamedControls(root), 'controls without an accessible name').toEqual([]);

beforeEach(() => {
  useStore.setState({ language: 'id', isAssistiveMode: false, isThinking: false, isAiDrawerOpen: false } as any);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ primaryIp: 'localhost', addresses: [], port: 3030, primaryUrl: '', hostname: 'x' }) })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('accessible names: app chrome', () => {
  it('SidebarItem', () => {
    render(<SidebarItem icon={Settings} label="Pengaturan" active onClick={() => {}} />);
    expect(screen.getByRole('button', { name: 'Pengaturan' })).toHaveAttribute('aria-current', 'page');
    expectAllNamed();
  });

  it('AiStatusBadge (all action variants) is one status region with named buttons', () => {
    const { rerender } = render(
      <AiStatusBadge status={{ mode: 'unavailable', text: 'AI Tidak Tersedia', detail: 'belum terhubung', color: 'text-amber-700', dot: 'bg-amber-500', action: 'OPEN_SETTINGS' }} onPullModel={() => {}} onClick={() => {}} />,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Opsi Ollama/ })).toBeInTheDocument();
    expectAllNamed();
    rerender(
      <AiStatusBadge status={{ mode: 'ollama', text: 'Mode Offline', detail: 'Ollama', color: 'text-emerald-800', dot: 'bg-emerald-500', action: 'PULL_MODEL' }} onPullModel={() => {}} />,
    );
    expect(screen.getByRole('button', { name: 'Unduh Model' })).toBeInTheDocument();
    expectAllNamed();
  });

  it('ToastContainer: errors are alerts, others status; dismiss button is named', async () => {
    render(<ToastContainer />);
    act(() => {
      toast.info('Halo info', 60_000);
      toast.error('Gagal total', 60_000);
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Gagal total');
    expect(screen.getAllByRole('status')[0]).toHaveTextContent('Halo info');
    expect(screen.getByRole('region', { name: 'Notifikasi' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Tutup notifikasi' })).toHaveLength(2);
    expectAllNamed();
  });

  it('SaveMenu (closed and open)', () => {
    render(<SaveMenu onExportClick={() => {}} />);
    const trigger = screen.getAllByRole('button', { expanded: false })[0];
    expect(trigger).toHaveAttribute('aria-haspopup', 'true');
    fireEvent.click(trigger);
    expect(screen.getAllByRole('button', { expanded: true }).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Nama Papan Pembelajaran')).toBeInTheDocument();
    expectAllNamed();
  });

  it('DrawingToolbar: toolbar role, named buttons, every flyout panel', () => {
    render(<DrawingToolbar canvasRef={{ current: null }} onImageUpload={() => {}} onDeleteSelection={() => {}} onZoom={() => {}} />);
    expect(screen.getByRole('toolbar', { name: 'Alat gambar' })).toBeInTheDocument();
    expectAllNamed();
    for (const name of [/Coret & Hapus/, /Bentuk & Garis/, /Teks & Tipografi/, /Alat & Aplikasi/]) {
      const btn = screen.getAllByRole('button', { name }).find((b) => b.hasAttribute('aria-expanded'))!;
      fireEvent.click(btn);
      expect(btn).toHaveAttribute('aria-expanded', 'true');
      expectAllNamed();
      fireEvent.click(btn);
    }
  });

  it('AssistiveDock', () => {
    useStore.setState({ isAssistiveMode: true } as any);
    render(<AssistiveDock />);
    expect(screen.getByRole('button', { name: /Rencana Pelajaran/ })).toBeInTheDocument();
    expectAllNamed();
  });

  it('FileUploadButton + AiResultBar', () => {
    render(<><FileUploadButton /><AiResultBar /></>);
    expect(screen.getByRole('button', { name: /Unggah file/ })).toBeInTheDocument();
    expectAllNamed();
  });

  it('ChatMessageItem (assistant message with telemetry actions)', () => {
    render(<ChatMessageItem message={{ id: 'm1', role: 'model', text: 'Halo **dunia**\n\n```js\nconsole.log(1)\n```', telemetryId: 't1' } as any} isLatest isThinking={false} />);
    expect(screen.getByRole('button', { name: 'Puas dengan jawaban ini' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /Bacakan jawaban/ })).toBeInTheDocument();
    expectAllNamed();
  });
});

describe('accessible names: dialogs', () => {
  it('ShareDialog, QuickGuideModal and LessonPlanner expose only named controls', async () => {
    render(<ShareDialog isOpen onClose={() => {}} roomId="ROOM1" />);
    await screen.findByRole('dialog');
    expectAllNamed();
    cleanup();
    render(<QuickGuideModal isOpen onClose={() => {}} />);
    await screen.findByRole('dialog');
    expectAllNamed();
    cleanup();
    render(<LessonPlanner open onClose={() => {}} />);
    expectAllNamed();
  });
});

describe('accessible names: board tools / widgets', () => {
  const tools: [string, React.ReactElement][] = [
    ['TimerTool', <TimerTool key="t" config={{ seconds: 60, mode: 'TIMER' }} />],
    ['CalculatorTool', <CalculatorTool key="c" />],
    ['ScoreboardTool', <ScoreboardTool key="s" />],
    ['SpinWheelTool', <SpinWheelTool key="w" />],
    ['TodoListTool', <TodoListTool key="d" />],
    ['FlashcardTool', <FlashcardTool key="f" config={{ front: 'A', back: 'B' } as any} />],
    ['UnitConverterTool', <UnitConverterTool key="u" />],
    ['AttendanceTool', <AttendanceTool key="a" />],
    ['NotesTool', <NotesTool key="n" />],
    ['QuizTool', <QuizTool key="q" />],
    ['MathGraphTool', <MathGraphTool key="m" />],
    ['BoardSettingsTool', <BoardSettingsTool key="b" />],
    ['PeriodicTableTool', <PeriodicTableTool key="p" />],
  ];
  for (const [name, el] of tools) {
    it(name, () => {
      const { container } = render(el);
      expectAllNamed(container);
    });
  }

  it('DomOverlay widget frame: group with name + keyboard help, titlebar buttons named', () => {
    useStore.setState({
      domElements: {
        w1: { id: 'w1', html: '<p>isi</p>', x: 100, y: 100, width: 320, height: 200, scaleX: 1, scaleY: 1, rotation: 0, zIndex: 1, config: { title: 'Catatan' } },
      },
      viewportTransform: [1, 0, 0, 1, 0, 0],
    } as any);
    render(<DomOverlay />);
    const widget = screen.getByRole('group', { name: 'Widget: Catatan' });
    expect(widget).toHaveAttribute('tabindex', '0');
    expect(widget).toHaveAttribute('aria-keyshortcuts', expect.stringContaining('Shift+ArrowLeft'));
    expect(widget).toHaveAccessibleDescription(/Panah: geser 10 piksel/);
    expect(screen.getByRole('button', { name: 'Layar penuh: Catatan' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tutup komponen: Catatan' })).toBeInTheDocument();
    expectAllNamed();
  });
});
