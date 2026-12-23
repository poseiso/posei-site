---
title: "{{ replace .File.ContentBaseName "-" " " | title }}"
summary: ""
date: {{ .Date | time.Format "2006-01-02" }}
---

