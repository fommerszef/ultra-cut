import { CheckIcon } from "./icons";

export const StepIndicator = ({
  step,
  sectionsValidated,
  onStepChange,
}: {
  step: 1 | 2;
  sectionsValidated: boolean;
  onStepChange: (step: 1 | 2) => void;
}) => {
  const steps: { index: 1 | 2; label: string }[] = [
    { index: 1, label: "Analyze" },
    { index: 2, label: "Cut" },
  ];

  return (
    <nav className="steps">
      {steps.map(({ index, label }) => {
        const completed = index === 1 && sectionsValidated && step === 2;
        const reachable = index === 1 || sectionsValidated;
        return (
          <button
            key={index}
            className={[
              "step",
              index === step ? "is-active" : "",
              completed ? "is-complete" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            disabled={!reachable}
            onClick={() => reachable && onStepChange(index)}
            title={reachable ? label : "Analyze the audio first"}
          >
            <span className="step-badge">
              {completed ? <CheckIcon size={10} strokeWidth={2.2} /> : index}
            </span>
            <span className="step-label">{label}</span>
          </button>
        );
      })}
    </nav>
  );
};
