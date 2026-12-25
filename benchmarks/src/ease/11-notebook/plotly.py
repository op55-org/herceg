# A notebook cell: update_layout returns the figure, which the notebook displays.
import plotly.express as px
from data import services

fig = px.line(
    services,
    x="time",
    y="latency",
    color="service",
    title="Latency by service",
    labels={"latency": "ms"},
)
fig.update_layout(hovermode="x")
