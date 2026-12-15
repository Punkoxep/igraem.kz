/**
 * @file TournamentsStubTab.tsx
 * @description Экран-заглушка вкладки «Турниры» строго по макету Figma (#4258:5431).
 */
import React from 'react';
import { Trophy } from 'lucide-react';
import { Language, translations } from '../../i18n/translations';
import footballBallImg from '../../assets/auth/football-ball.png';
import basketballBallImg from '../../assets/auth/basketball-ball.png';

interface TournamentsStubTabProps {
  currentLang?: Language;
}

export const TournamentsStubTab: React.FC<TournamentsStubTabProps> = ({
  currentLang = 'ru',
}) => {
  const t = translations[currentLang]?.tournamentsStub || translations.ru.tournamentsStub;

  return (
    <div
      data-testid="tournaments-stub-screen"
      className="flex-1 w-full overflow-y-auto bg-secondary text-foreground flex flex-col items-center animate-tab-view"
    >
      <div className="w-full max-w-[520px] flex-1 flex flex-col">
        {/* Hero Banner Card (#4258:5435) */}
        <div className="p-4 w-full shrink-0">
          <div className="relative w-full h-[223px] rounded-[22px] bg-brand-dark overflow-hidden p-4">
            <img
              src={footballBallImg}
              alt=""
              aria-hidden="true"
              className="pointer-events-none select-none absolute -left-[38px] top-[122px] w-[250px] h-[250px] sm:w-[275px] sm:h-[275px] object-cover blur-[2px]"
            />
            <img
              src={basketballBallImg}
              alt=""
              aria-hidden="true"
              className="pointer-events-none select-none absolute right-[-20px] sm:left-[161px] sm:right-auto top-[112px] w-[196px] h-[196px] sm:w-[216px] sm:h-[216px] object-cover"
            />
            <div className="relative z-10 flex flex-col gap-2 max-w-[338px]">
              <h1 className="text-[28px] sm:text-[30px] leading-[34px] sm:leading-[36px] font-bold text-white whitespace-pre-line tracking-tight">
                {t.heroTitle}
              </h1>
              <p className="text-base leading-6 font-semibold text-white">
                {t.heroSubtitle}
              </p>
            </div>
          </div>
        </div>

        {/* Empty In-Development Block (#4258:7170) */}
        <div className="flex-1 px-6 py-6 flex flex-col items-center justify-center gap-4 text-center">
          <Trophy
            className="w-[72px] h-[72px] text-foreground stroke-[1.5]"
            aria-hidden="true"
          />
          <div className="flex flex-col items-center gap-2 max-w-[384px]">
            <h2 className="text-[20px] leading-[28px] font-semibold text-foreground whitespace-pre-line">
              {t.emptyTitle}
            </h2>
            <p className="text-sm leading-5 font-normal text-muted-foreground whitespace-pre-line">
              {t.emptyDesc}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
