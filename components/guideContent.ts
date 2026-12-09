/** The text of the "Cara pakai" screen. Describe only what the app really does. */
export interface GuideStep {
  task: string;
  how: string;
  /** Words to say to Trido. */
  say?: string;
  /** A request the teacher can send to the Asisten with one tap. */
  tryPrompt?: string;
}

export interface GuideSection {
  id: 'mulai' | 'suara' | 'papan' | 'alat' | 'akses';
  title: string;
  steps: GuideStep[];
}

export const GUIDE: Record<'id' | 'en', GuideSection[]> = {
  id: [
    {
      id: 'mulai',
      title: 'Mulai mengajar',
      steps: [
        { task: 'Siapkan satu pelajaran', how: 'Buka Asisten, tulis topik dan kelasnya. Trido menaruh kartu pelajaran di papan.', tryPrompt: 'Siapkan pelajaran fotosintesis untuk kelas 7' },
        { task: 'Buat peta konsep', how: 'Minta Asisten membuat peta konsep dari topik Anda.', tryPrompt: 'Buatkan peta konsep sistem tata surya' },
        { task: 'Buat kuis cepat', how: 'Minta kuis pilihan ganda, lalu kerjakan bersama di papan.', tryPrompt: 'Buat kuis 5 soal tentang pecahan' },
        { task: 'Batalkan hasil Trido', how: 'Tekan "Batalkan" pada pemberitahuan yang muncul setelah Trido mengubah papan.' },
      ],
    },
    {
      id: 'suara',
      title: 'Bicara dengan Trido',
      steps: [
        { task: 'Nyalakan pendengar', how: 'Tekan tombol "Hey Trido" di bilah bawah, izinkan mikrofon, lalu selalu awali dengan "Trido".' },
        { task: 'Menunjuk di papan', how: 'Garis bawahi, lingkari, atau sorot kata atau kartu. Sentuh kartu dulu bila ingin bilang "ini".', say: 'Trido, lingkari klorofil' },
        { task: 'Memilih yang lain atau menghapus tanda', how: 'Tanda bisa juga diketuk untuk menghapusnya.', say: 'Trido, yang lain · Trido, hapus tanda' },
        { task: 'Mengikuti alur pelajaran', how: 'Trido menunjukkan langkah berikutnya dan menunggu Anda.', say: 'Trido, lanjut · Trido, kembali' },
        { task: 'Mengatur kartu', how: 'Geser, rapikan, atau perbesar satu kartu.', say: 'Trido, rapikan papan · Trido, geser kartu kuis ke kanan' },
        { task: 'Membuka bagian aplikasi', how: 'Pengaturan, ekspor, riwayat, bagikan, panduan, Asisten, Mode Kelas, halaman.', say: 'Trido, buka pengaturan · Trido, tutup' },
        { task: 'Membuka alat kelas', how: 'Timer, absen, roda giliran, kalkulator, atau kuis.', say: 'Trido, timer 5 menit' },
        { task: 'Membatalkan', how: 'Membatalkan perubahan terakhir Trido.', say: 'Trido, batalkan' },
        { task: 'Menghentikan', how: 'Menghentikan Asisten atau permintaan yang belum terkirim.', say: 'Trido, berhenti · Trido, berhenti mendengarkan' },
        { task: 'Minta materi', how: 'Permintaan materi diteruskan ke Asisten setelah 2 detik; ucapkan "batal" bila salah.', say: 'Trido, jelaskan fotosintesis' },
      ],
    },
    {
      id: 'papan',
      title: 'Mengatur papan',
      steps: [
        { task: 'Memilih dan memindahkan', how: 'Pakai alat Pilih (tombol V). Kartu digeser dengan menahan judulnya.' },
        { task: 'Menulis dan menghapus', how: 'Pena dan penghapus ada di bilah kiri (tombol P dan E). Teks dengan tombol T.' },
        { task: 'Melihat lebih dekat', how: 'Cubit dengan dua jari, atau tekan Ctrl + dan Ctrl -. Ctrl 0 kembali ke ukuran awal.' },
        { task: 'Memperbesar satu kartu', how: 'Tekan ikon layar penuh di judul kartu.' },
        { task: 'Menyimpan', how: 'Papan tersimpan otomatis di perangkat. Buka lagi lewat Riwayat Sesi, atau kirim lewat Bagikan.' },
      ],
    },
    {
      id: 'alat',
      title: 'Alat kelas',
      steps: [
        { task: 'Mengatur waktu', how: 'Buka Alat & Aplikasi di bilah kiri, pilih Timer.' },
        { task: 'Memilih siswa secara acak', how: 'Roda giliran memilih satu nama.' },
        { task: 'Mencatat kehadiran', how: 'Daftar hadir menyimpan tanda hadir untuk sesi ini.' },
        { task: 'Menghitung', how: 'Kalkulator sains dan grafik ada di Alat & Aplikasi.' },
      ],
    },
    {
      id: 'akses',
      title: 'Aksesibilitas',
      steps: [
        { task: 'Mengajar dari jauh layar', how: 'Nyalakan Mode Kelas di menu: huruf dan tombol menjadi lebih besar.' },
        { task: 'Mengajar tanpa sentuhan', how: 'Tombol "Hey Trido" menjalankan perintah suara; Mode Asistif menambah tombol besar.' },
        { task: 'Mendengarkan materi', how: 'Minta Trido membacakan isi kartu.', tryPrompt: 'Bacakan materi di papan' },
        { task: 'Memakai papan ketik', how: 'Tombol Tab berpindah antar tombol, Esc menutup layar yang terbuka.' },
      ],
    },
  ],
  en: [
    {
      id: 'mulai',
      title: 'Start teaching',
      steps: [
        { task: 'Prepare a lesson', how: 'Open the Assistant and type the topic and grade. Trido puts lesson cards on the board.', tryPrompt: 'Prepare a photosynthesis lesson for grade 7' },
        { task: 'Make a concept map', how: 'Ask the Assistant for a concept map of your topic.', tryPrompt: 'Make a concept map of the solar system' },
        { task: 'Make a quick quiz', how: 'Ask for multiple choice questions and answer them together on the board.', tryPrompt: 'Make a 5 question quiz about fractions' },
        { task: 'Undo what Trido did', how: 'Press "Batalkan" on the notice that appears after Trido changes the board.' },
      ],
    },
    {
      id: 'suara',
      title: 'Talk to Trido',
      steps: [
        { task: 'Turn on listening', how: 'Press "Hey Trido" on the bottom bar, allow the microphone, and always start with "Trido".' },
        { task: 'Point at the board', how: 'Underline, circle or highlight words or a card. Touch a card first to say "this".', say: 'Trido, circle chlorophyll' },
        { task: 'Pick another match or remove marks', how: 'You can also tap a mark to remove it.', say: 'Trido, the other one · Trido, remove marks' },
        { task: 'Follow the lesson', how: 'Trido shows the next step and waits for you.', say: 'Trido, next · Trido, back' },
        { task: 'Arrange cards', how: 'Move, tidy up or focus a card.', say: 'Trido, tidy up the board · Trido, move this right' },
        { task: 'Open parts of the app', how: 'Settings, export, history, share, guide, assistant, pages.', say: 'Trido, open settings · Trido, close' },
        { task: 'Open a classroom tool', how: 'Timer, attendance, spin wheel, calculator or quiz.', say: 'Trido, timer 5 minutes' },
        { task: 'Undo', how: 'Takes back the last thing Trido changed.', say: 'Trido, undo' },
        { task: 'Stop', how: 'Stops the Assistant or a request not sent yet.', say: 'Trido, stop · Trido, stop listening' },
        { task: 'Ask for material', how: 'Content requests go to the Assistant after 2 seconds; say "cancel" if it heard wrong.', say: 'Trido, explain photosynthesis' },
      ],
    },
    {
      id: 'papan',
      title: 'Arrange the board',
      steps: [
        { task: 'Select and move', how: 'Use the Select tool (V). Drag a card by its title.' },
        { task: 'Write and erase', how: 'Pen and eraser are on the left bar (P and E). Text is T.' },
        { task: 'Look closer', how: 'Pinch with two fingers, or Ctrl + and Ctrl -. Ctrl 0 resets.' },
        { task: 'Enlarge one card', how: 'Press the full screen icon on the card title.' },
        { task: 'Save', how: 'The board saves on this device. Reopen it from Session History, or send it with Share.' },
      ],
    },
    {
      id: 'alat',
      title: 'Classroom tools',
      steps: [
        { task: 'Time an activity', how: 'Open Tools & Apps on the left bar and choose Timer.' },
        { task: 'Pick a student at random', how: 'The spin wheel picks one name.' },
        { task: 'Take attendance', how: 'The attendance list keeps marks for this session.' },
        { task: 'Calculate', how: 'Scientific and graphing calculators are in Tools & Apps.' },
      ],
    },
    {
      id: 'akses',
      title: 'Accessibility',
      steps: [
        { task: 'Teach away from the screen', how: 'Turn on Kelas Mode in the menu for bigger text and buttons.' },
        { task: 'Teach without touching', how: 'The "Hey Trido" button runs voice commands; Assistive Mode adds big buttons.' },
        { task: 'Hear the material', how: 'Ask Trido to read a card aloud.', tryPrompt: 'Read the material on the board aloud' },
        { task: 'Use a keyboard', how: 'Tab moves between buttons, Esc closes the open screen.' },
      ],
    },
  ],
};
