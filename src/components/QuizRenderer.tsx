"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { BookmarkPlus, Check, CheckCircle2, XCircle } from "lucide-react";

export type QuizData = {
  question: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
};

function QuizCard({
  quiz,
  onAnswer,
  onSaveFlashcard,
}: {
  quiz: QuizData;
  onAnswer?: (index: number, option: string, isCorrect: boolean) => void;
  onSaveFlashcard?: (quiz: QuizData) => Promise<void> | void;
}) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [showResult, setShowResult] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const safeCorrectIdx =
    Number.isInteger(quiz.correctAnswerIndex) &&
    quiz.correctAnswerIndex >= 0 &&
    quiz.correctAnswerIndex < quiz.options.length
      ? quiz.correctAnswerIndex
      : -1;

  const handleSelect = (idx: number) => {
    if (showResult) return;
    setSelectedIdx(idx);
    setShowResult(true);
    const isCorrect = safeCorrectIdx >= 0 && idx === safeCorrectIdx;
    onAnswer?.(idx, quiz.options[idx] ?? "", isCorrect);
  };

  const handleSave = async () => {
    if (!onSaveFlashcard || saving || saved) return;
    setSaving(true);
    try {
      await onSaveFlashcard(quiz);
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w-full max-w-2xl mx-auto p-8 bg-white rounded-[24px] shadow-sm border border-slate-200 relative overflow-hidden">
      <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-indigo-500 to-purple-500" />
      <div className="flex items-start justify-between gap-4 mt-2 mb-8">
        <h2 className="text-2xl font-bold text-slate-800 leading-tight">{quiz.question}</h2>
        {onSaveFlashcard && (
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || saved}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:text-indigo-700 hover:border-indigo-300 hover:bg-indigo-50 transition-colors cursor-pointer disabled:opacity-60"
            title="Save to spaced-repetition flashcards"
          >
            {saved ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" /> Saved
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3.5 h-3.5" /> Save card
              </>
            )}
          </button>
        )}
      </div>

      <div className="space-y-4">
        {quiz.options.map((opt, idx) => {
          const isSelected = selectedIdx === idx;
          const isCorrect = safeCorrectIdx >= 0 && idx === safeCorrectIdx;

          let btnClass =
            "w-full text-left p-5 rounded-xl border-2 transition-all flex justify-between items-center group ";

          if (!showResult) {
            btnClass +=
              "border-slate-200 text-slate-700 hover:border-indigo-500 hover:text-indigo-700 hover:bg-indigo-50/50 cursor-pointer";
          } else {
            if (isCorrect) btnClass += "border-emerald-500 bg-emerald-50 text-emerald-800";
            else if (isSelected && !isCorrect) btnClass += "border-rose-500 bg-rose-50 text-rose-800";
            else btnClass += "border-slate-200 text-slate-400 opacity-50 bg-slate-50";
          }

          return (
            <button
              key={idx}
              type="button"
              onClick={() => handleSelect(idx)}
              disabled={showResult}
              className={btnClass}
            >
              <span className="font-medium text-lg">{opt}</span>
              {showResult && isCorrect && <CheckCircle2 className="w-7 h-7 text-emerald-500 shrink-0" />}
              {showResult && isSelected && !isCorrect && (
                <XCircle className="w-7 h-7 text-rose-500 shrink-0" />
              )}
            </button>
          );
        })}
      </div>

      {showResult && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-8 p-6 bg-slate-50 rounded-xl border border-slate-200"
        >
          <h3 className="font-bold text-slate-700 mb-2 flex items-center gap-2">
            <span className="text-xl">💡</span> Explanation
          </h3>
          <p className="text-slate-600 leading-relaxed text-base">{quiz.explanation}</p>
        </motion.div>
      )}
    </div>
  );
}

export default function QuizRenderer({
  quiz,
  onAnswer,
  onSaveFlashcard,
}: {
  quiz: QuizData;
  onAnswer?: (index: number, option: string, isCorrect: boolean) => void;
  onSaveFlashcard?: (quiz: QuizData) => Promise<void> | void;
}) {
  const quizKey = `${quiz.question}|${quiz.options.join("|")}|${quiz.correctAnswerIndex}`;
  return <QuizCard key={quizKey} quiz={quiz} onAnswer={onAnswer} onSaveFlashcard={onSaveFlashcard} />;
}
