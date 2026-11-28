import {getModule} from '../assets/content.js';
import {gradeChoice} from '../assets/course.js';
import {getFinalCheck, gradeFinalCheck} from '../assets/final-check.js';

const noAnswers = 'Я пока не вижу твоих ответов. Ответь хотя бы на одну ситуацию, и я помогу разобраться.';

export function isReviewRequest(text) {
  const normalized = text.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
  return /что у меня (неверно|неправильно)|где (у меня )?ошиб(ка|ки)|в чем (моя )?ошибка|что я сделала не так|(?:проверь|разбери)(?:,? пожалуйста,?)? мои ответы|что мне повторить/u.test(normalized);
}

export function buildReview(progress, moduleId) {
  if (progress == null) return noAnswers;
  const module = getModule(moduleId);
  if (!module || progress?.module !== moduleId ||
      !Array.isArray(progress.answers) || progress.answers.length > 12 ||
      !Number.isSafeInteger(progress.helpCount) || progress.helpCount < 0) return null;

  const first = new Map();
  for (const answer of progress.answers) {
    const situation = module.cases.find(item => item.id === answer?.caseId);
    if (!situation || !situation.options.some(([id]) => id === answer.choice) ||
        !Number.isSafeInteger(answer.attempt) || answer.attempt < 1) return null;
    const evidence = answer.evidence ?? [];
    if (!Array.isArray(evidence) || new Set(evidence).size !== evidence.length ||
        evidence.some(id => !situation.evidence?.some(([key]) => key === id))) return null;
    const previous = first.get(situation.id);
    if (!previous || answer.attempt < previous.attempt) {
      first.set(situation.id, {situation, attempt: answer.attempt, correct: gradeChoice(situation, answer.choice, evidence)});
    }
  }

  const {questions, pairs, matchingReview} = getFinalCheck(moduleId);
  let final;
  if (progress.final !== null) {
    try {
      final = gradeFinalCheck({
        version: 2, module: moduleId,
        multiple: questions.map((_, i) => progress.final['q' + i]),
        matching: progress.final.pairs
      });
    } catch {
      return null;
    }
  }
  if (!first.size && !final) return noAnswers;

  const lines = [...first.values()]
    .map(({situation, correct}, i) => correct ? null : `Ситуация №${i + 1}. ${situation.question} ${situation.hint}`)
    .filter(Boolean).slice(0, 3);

  if (final) {
    questions.forEach((question, i) => {
      if (final.correct[i]) return;
      const chosen = final.multiple[i];
      const extra = chosen.some(value => !question.key.includes(value));
      const missing = question.key.some(value => !chosen.includes(value));
      const issue = extra && missing ? 'Есть лишние варианты, а часть подходящих пропущена.'
        : extra ? 'Ты отметила лишние варианты.' : 'Ты отметила не все подходящие варианты.';
      lines.push(`Итоговый вопрос №${i + 1}. ${question.title} ${issue} ${question.review}`);
    });
    const mismatches = pairs.filter((_, i) => final.matching[i] !== i).length;
    if (mismatches) lines.push(`Сопоставление. Пар с ошибкой ${mismatches} из ${pairs.length}. ${matchingReview}`);
  }
  if (!lines.length) return final
    ? 'В ответах, которые я вижу, ошибок нет. Итоговая проверка выполнена верно.'
    : 'В первых ответах, которые я вижу, ошибок нет. Можешь продолжить практику.';
  return [...lines, 'Какую ситуацию хочешь разобрать первой?'].join('\n\n');
}
