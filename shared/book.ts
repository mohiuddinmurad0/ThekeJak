export const PRICE = 1490;
export const BOOK_STORIES = 5;

export const templates = {
  family: {
    name: 'পরিবার', mood: 'family', cover: 'আমাদের পরিবারের গল্প',
    detail: 'পুরোনো ছবির পেছনের গল্পগুলো একসঙ্গে রাখুন।',
    prompts: ['এই ছবিটার পেছনের গল্প কী?', 'ছোটবেলার কোন স্মৃতিটা মনে পড়ে?', 'পরিবারের কোন রীতিটা আপনার প্রিয়?', 'একসঙ্গে কাটানো কোন দিনটা বিশেষ?', 'পরের প্রজন্মকে কী বলতে চান?'],
  },
  anniversary: {
    name: 'অ্যানিভার্সারি', mood: 'anniversary', cover: 'আমাদের একসঙ্গে পথচলা',
    detail: 'প্রথম দেখা থেকে আজ পর্যন্ত, দুজনের গল্প।',
    prompts: ['প্রথম দেখা কীভাবে হয়েছিল?', 'প্রথম একসঙ্গে কোথায় ঘুরতে গিয়েছিলেন?', 'ওর কোন অভ্যাসটা আপনাকে হাসায়?', 'একসঙ্গে কোন সময়টা পার করার কথা মনে পড়ে?', 'আজ সঙ্গীকে কী বলতে চান?'],
  },
  farewell: {
    name: 'ফেয়ারওয়েল', mood: 'farewell', cover: 'আমাদের সবার কাছ থেকে',
    detail: 'সবার মনের কথা মিলিয়ে বিদায়ের উপহার।',
    prompts: ['ওর সঙ্গে কোন মুহূর্তটা সবচেয়ে মনে থাকবে?', 'সবচেয়ে মজার ঘটনাটা কী?', 'ওর কাছ থেকে কী শিখেছেন?', 'আরেকজন বন্ধুর কী স্মৃতি আছে?', 'আগামী দিনের জন্য কী শুভকামনা দেবেন?'],
  },
} as const;

export type Template = keyof typeof templates;
export const templateKeys = Object.keys(templates) as Template[];
export const isTemplate = (value: unknown): value is Template => typeof value === 'string' && Object.hasOwn(templates, value);

export type Status = 'pending_payment' | 'collecting' | 'submitted' | 'draft_ready' | 'revision_requested' | 'approved' | 'delivered' | 'cancelled';
export const statusText: Record<Status, string> = {
  pending_payment: 'পেমেন্ট যাচাই বাকি', collecting: 'গল্প সংগ্রহ চলছে', submitted: 'বই তৈরি হচ্ছে',
  draft_ready: 'খসড়া প্রস্তুত', revision_requested: 'সংশোধন চলছে', approved: 'ফাইনাল PDF তৈরি হচ্ছে',
  delivered: 'বই প্রস্তুত', cancelled: 'অর্ডার বন্ধ',
};
export type Story = { order_id: string; position: number; title: string | null; body: string | null; contributor_name: string | null };
export type Asset = { id: string; order_id: string; story_position: number; kind: 'photo' | 'audio'; slot: number; caption: string | null; bucket_id: string; object_key: string };
export type Book = { id: string; kind: 'draft' | 'final'; version_no: number; object_key: string };
export type Payment = { transaction_id: string; verified_at: string | null; verified_amount_bdt: number | null };
export type BankTransferDetails = {
  bankName: string;
  accountName: string;
  accountNumber: string;
  branch: string;
  routingNumber: string;
};
export type Order = { id: string; template: Template; recipient_name: string; gift_from: string | null; amount_bdt: number; status: Status; revision_note: string | null; created_at: string };
export type OrderDetail = Order & { stories: Story[]; assets: Asset[]; payments: Payment[]; book_versions: Book[] };
