---
title: "{{ replace .File.ContentBaseName "-" " " | title }}"
medium: "Watercolor"
date: {{ .Date | time.Format "2006-01-02" }}
---

