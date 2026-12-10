import { MessageCircleQuestionMark } from 'lucide-react';
import type { Question } from '../../agent/questions';

/**
 * A question from the model (agent/questions.ts), above the message box: its answers to click, a note that the box
 * takes an answer in the person's own words, and Skip. Everything the model wrote is drawn as plain text.
 */
export function QuestionCard({ question, onAnswer, onSkip }: { question: Question; onAnswer: (words: string) => void; onSkip: () => void }) {
  return (
    <div className="question glass" role="group" aria-labelledby={`${question.id}-text`}>
      <div className="question-head"><MessageCircleQuestionMark size={15} aria-hidden="true" /> <span>A question before it goes on</span></div>
      <p className="question-text" id={`${question.id}-text`}>{question.text}</p>
      {question.options.length > 0 && (
        <div className="question-options">
          {question.options.map(option => (
            <button key={option.label} type="button" className="btn btn-glass press question-option" onClick={() => onAnswer(option.label)}>
              <span className="title">{option.label}</span>
              {option.description && <span className="sub">{option.description}</span>}
            </button>
          ))}
        </div>
      )}
      <div className="question-foot">
        <span>{question.options.length ? 'Or write your own answer below and send it.' : 'Write your answer below and send it.'}</span>
        <button type="button" className="btn-link" onClick={onSkip} title="Let it go on by its own judgment">Skip</button>
      </div>
    </div>
  );
}
