from typing import Literal

import numpy as np

import herceg as hg
import herceg.express as hx

# Restaurant bills and tips: 240 tables, smokers and not.
rng = np.random.default_rng(3)
bill = rng.gamma(4.5, 4.4, 240).round(2)
smoker = rng.choice(["smoker", "non-smoker"], 240, p=[0.4, 0.6])
rate = np.where(smoker == "smoker", 0.12, 0.16)
tip = np.clip(bill * rate + rng.normal(0.4, 0.9, 240), 1, None).round(2)
tips = {"total_bill": bill, "tip": tip, "smoker": smoker}


def chart(theme: Literal["light", "dark"] = "light") -> hg.Chart:
    return hx.regplot(tips, x="total_bill", y="tip", series="smoker", title="Tips", theme=theme)
