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
        { task: 'Nyalakan pendengar', how: 'Aktifkan Mode Asistif di Pengaturan > Audio & Inklusif, lalu tekan tombol dengarkan. Selalu awali dengan "Trido".' },
        { task: 'Buka alat kelas', how: 'Timer, absen, roda giliran, kalkulator, atau kuis.', say: 'Trido, timer 5 menit' },
        { task: 'Atur halaman', how: 'Tambah halaman atau pusatkan tampilan.', say: 'Trido, halaman baru' },
        { task: 'Bersihkan papan', how: 'Trido selalu bertanya dulu. Jawab "ya" untuk melanjutkan.', say: 'Trido, bersihkan papan' },
        { task: 'Minta penjelasan', how: 'Pertanyaan dan permintaan materi diteruskan ke Asisten.', say: 'Trido, jelaskan fotosintesis' },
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
        { task: 'Mengajar tanpa sentuhan', how: 'Mode Asistif menampilkan tombol besar dan pendengar suara.' },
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
        { task: 'Turn on listening', how: 'Enable Assistive Mode in Settings > Audio, then press the listen button. Always start with "Trido".' },
        { task: 'Open a classroom tool', how: 'Timer, attendance, spin wheel, calculator or quiz.', say: 'Trido, timer 5 minutes' },
        { task: 'Manage pages', how: 'Add a page or center the view.', say: 'Trido, new page' },
        { task: 'Clear the board', how: 'Trido always asks first. Answer "yes" to go on.', say: 'Trido, bersihkan papan' },
        { task: 'Ask for an explanation', how: 'Questions and content requests go to the Assistant.', say: 'Trido, explain photosynthesis' },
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
        { task: 'Teach without touching', how: 'Assistive Mode shows big buttons and voice listening.' },
        { task: 'Hear the material', how: 'Ask Trido to read a card aloud.', tryPrompt: 'Read the material on the board aloud' },
        { task: 'Use a keyboard', how: 'Tab moves between buttons, Esc closes the open screen.' },
      ],
    },
  ],
};
